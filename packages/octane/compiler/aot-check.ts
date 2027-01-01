// AOT fast-path checker (rules 1-6; strict by default: findings fail the build).
//
// `bake build` (and `bake aot`) reads every .tsrx file of the app with OXC (@tsrx/oxc, the same
// parser Octane's compiler runs on) and warns where a template leaves the compiler's AOT path:
// the template program, the per-binding patchers and auto-memo. The runtime would fall back to a
// generic path there (the app gets slower); strict AOT (the default, fail closed) makes each such
// site a build error. Every finding names the file, line and column, the rule, what it costs and how to fix it, the way
// react-doctor does for React.
//
//   aot-trackable-expression  (rule 1) template positions read only trackable values and call
//                             only pure functions (no Math.random / Date.now / I/O / mutation,
//                             no reads of a `let` that a handler reassigns, no DOM globals)
//   aot-for-key               (rule 2) every @for has a key that is neither the index nor a
//                             constant nor impure
//   aot-control-flow          (rule 3) shapes the universal compiler lowers to plans: no dynamic
//                             tag names, no host spreads / host `key` / `children` / repeated
//                             props, no JSX values in child holes, no descriptor children
//   aot-template-program      (rule 4) every `@for` row is one static host plan the runtime
//                             mounts as a template program run (`mount-template-run`: one
//                             program, N rows of slot values). What makes a row fall back to
//                             per-row `mount-template` or plain create / insert: a fragment
//                             root, control flow or a component inside the row, a `ref`, two
//                             handlers of one event type on a node, a handler that can be
//                             undefined, a text hole that can be non-text
//   aot-static-style          (rule 5) `class` is a literal or a finite set of literals (no
//                             string built from data); `style` objects have static keys and
//                             style text is not assembled at runtime
//   aot-signals               (rule 6) a signal handle bound in markup (`{count$}`, `class={tone$}`)
//                             updates its node alone; `.get()` during render subscribes the
//                             component, which renders again on every change. Reported where a
//                             binding would do: a read whose value only reaches text holes and
//                             host props (directly or through a render-body `const`), a signal
//                             created during render (a new handle every render), a handle passed
//                             as an event handler (not a function)
//
// Rule 4 follows what the compiler and runtime actually do, not the compiler's compile-time
// predicate alone: octane's isTemplateProgramForHost rejects any arrow handler, call or object in
// a row, yet such rows still collapse into one run at runtime (compiledCollapsedTemplateProgram /
// prepareCollapsedTemplateProgram in universal-core decide). tests/aot-check pins every rule-4
// case against the op stream of a real native build, so a compiler or runtime change that moves
// the line fails the test instead of drifting silently.
//
// `checkProject(root, { strict: true })` reports findings as errors; bake build then fails. The CLI
// resolves strict with resolveStrictAot: on unless --no-strict-aot or "bakenative": { "strictAot":
// false } in package.json turns it off (findings are then warnings and the report ends with
// "strict AOT is off").
//
// The shapes mirror the compiler (octane/dist/compiler/compile-universal.js: needsOrderedProps in
// compileHostElementAst, isComponentElement, isOwnerFreeForKey, moduleMutableBindings, the
// renderable hole of compileChildAst; descriptor-lowering.js for descriptor children, called
// directly). Template positions only: event handlers, effects and module code stay free JS.
//
// Escape hatch: `// bake-allow <rule> -- <reason>` (`{/* … */}` inside markup) on the reported line
// or alone on the line above. Allowed sites are counted and listed, with their reasons.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { parseSync } from 'bake-native/compiler';
import { classifyTags } from './lower-views.ts';

const here = dirname(fileURLToPath(import.meta.url));

export const RULES: Record<string, { rule: number; title: string }> = {
  'aot-trackable-expression': { rule: 1, title: 'template expressions are trackable and pure' },
  'aot-for-key': { rule: 2, title: '@for rows are keyed by item identity' },
  'aot-control-flow': { rule: 3, title: 'control flow in shapes the compiler lowers to plans' },
  'aot-template-program': { rule: 4, title: '@for rows mount as one template program run' },
  'aot-static-style': { rule: 5, title: 'class and style are static or a finite literal set' },
  'aot-signals': { rule: 6, title: 'signals are bound as handles, not read during render' },
};

// ---------------------------------------------------------------- compiler facts

// Descriptor children: the compiler's own predicate (descriptor-lowering.js is not in octane's
// export map, so it is loaded by path; when a future octane moves it, the local copy below runs).
let descriptorChildrenBindings: ((program: any, predicate: () => boolean) => Set<string>) | null = null;
try {
  const require = createRequire(join(here, 'package.json'));
  const pkg = require.resolve('octane/package.json');
  const file = join(dirname(pkg), 'dist/compiler/descriptor-lowering.js');
  if (existsSync(file))
    descriptorChildrenBindings = (await import(pathToFileURL(file).href)).collectDescriptorChildrenBindings;
} catch {
  /* fallback below */
}

function localDescriptorChildrenBindings(program: any): Set<string> {
  const out = new Set<string>();
  for (const s of program.body ?? []) {
    if (s.type !== 'ImportDeclaration') continue;
    for (const sp of s.specifiers ?? []) {
      const imported = sp.imported?.name ?? sp.imported?.value;
      if (
        (imported === 'ReactCompat' || imported === 'ReactCompatInline') &&
        /^octane\/react(\/server)?$/.test(s.source.value)
      )
        out.add(sp.local.name);
    }
  }
  return out;
}

// ---------------------------------------------------------------- AST helpers

const SKIP_KEYS = new Set(['type', 'start', 'end', 'loc', 'range', 'metadata', 'parent', 'raw', 'value']);
const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);
const JSX_TEMPLATE = new Set([
  'JSXElement',
  'JSXFragment',
  'JSXForExpression',
  'JSXIfExpression',
  'JSXSwitchExpression',
  'JSXTryExpression',
  'JSXCodeBlock',
]);

function children(node: any, fn: (child: any, key: string) => void): void {
  for (const key in node) {
    if (SKIP_KEYS.has(key) && !(key === 'value' && node.type === 'JSXAttribute')) continue;
    const v = node[key];
    if (Array.isArray(v)) {
      for (const c of v) if (c && typeof c === 'object' && typeof c.type === 'string') fn(c, key);
    } else if (v && typeof v === 'object' && typeof v.type === 'string') fn(v, key);
  }
}

function unwrap(n: any): any {
  while (
    n &&
    (n.type === 'ParenthesizedExpression' ||
      n.type === 'TSAsExpression' ||
      n.type === 'TSNonNullExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'ChainExpression' ||
      n.type === 'TypeCastExpression')
  )
    n = n.expression;
  return n;
}

function jsxName(el: any): string | null {
  const n = el?.openingElement?.name;
  return n?.type === 'JSXIdentifier' ? n.name : null;
}

function attrName(a: any): string | null {
  if (a?.type !== 'JSXAttribute') return null;
  if (a.name?.type === 'JSXIdentifier') return a.name.name;
  if (a.name?.type === 'JSXNamespacedName') return `${a.name.namespace.name}:${a.name.name.name}`;
  return null;
}

function patternNames(p: any, out: any[] = []): any[] {
  if (!p) return out;
  if (p.type === 'Identifier') out.push(p);
  else if (p.type === 'ObjectPattern')
    for (const q of p.properties) patternNames(q.type === 'RestElement' ? q.argument : q.value, out);
  else if (p.type === 'ArrayPattern') for (const q of p.elements) patternNames(q, out);
  else if (p.type === 'RestElement') patternNames(p.argument, out);
  else if (p.type === 'AssignmentPattern') patternNames(p.left, out);
  else if (p.type === 'TSParameterProperty') patternNames(p.parameter, out);
  return out;
}

function memberPath(n: any): string | null {
  n = unwrap(n);
  if (n?.type === 'Identifier') return n.name;
  if (n?.type === 'MemberExpression' && !n.computed && n.property?.type === 'Identifier') {
    const o = memberPath(n.object);
    return o === null ? null : `${o}.${n.property.name}`;
  }
  return null;
}

// ---------------------------------------------------------------- scopes

interface ScopeBinding {
  name: string;
  kind: string;
  node: any;
  init: any;
  scope: Scope;
  writes: { fn: Scope; node: any }[];
}

class Scope {
  parent: Scope | null;
  fn: Scope;
  names: Map<string, ScopeBinding>;
  constructor(parent: Scope | null, fn: Scope | null) {
    this.parent = parent;
    this.fn = fn ?? this;
    this.names = new Map();
  }
  declare(id: any, kind: string, init: any = null): void {
    if (!this.names.has(id.name))
      this.names.set(id.name, { name: id.name, kind, node: id, init, scope: this, writes: [] });
  }
  resolve(name: string): ScopeBinding | null {
    for (let s: Scope | null = this; s; s = s.parent) {
      const b = s.names.get(name);
      if (b) return b;
    }
    return null;
  }
}

/** Pass 1: a scope per function, block, loop, catch, `@for` and code block; declarations hoisted. */
function buildScopes(program: any): { root: Scope; scopeOf: Map<any, Scope> } {
  const scopeOf = new Map<any, Scope>();
  const root = new Scope(null, null);
  scopeOf.set(program, root);
  const declareVar = (decl: any, scope: Scope): void => {
    const target = decl.kind === 'var' ? scope.fn : scope;
    for (const d of decl.declarations)
      for (const id of patternNames(d.id)) target.declare(id, decl.kind, d.id.type === 'Identifier' ? d.init : null);
  };
  const visit = (node: any, scope: Scope): void => {
    let inner = scope;
    switch (node.type) {
      case 'FunctionDeclaration':
        if (node.id) scope.declare(node.id, 'function', node);
      // fallthrough
      case 'FunctionExpression':
      case 'ArrowFunctionExpression': {
        inner = new Scope(scope, null);
        if (node.type === 'FunctionExpression' && node.id) inner.declare(node.id, 'function', node);
        for (const p of node.params ?? []) for (const id of patternNames(p)) inner.declare(id, 'param');
        break;
      }
      case 'ClassDeclaration':
        if (node.id) scope.declare(node.id, 'class');
        break;
      case 'ImportDeclaration':
        for (const sp of node.specifiers ?? []) scope.declare(sp.local, 'import');
        break;
      case 'VariableDeclaration':
        declareVar(node, scope);
        break;
      case 'BlockStatement':
      case 'StaticBlock':
      case 'ForStatement':
      case 'ForInStatement':
      case 'ForOfStatement':
      case 'SwitchStatement':
      case 'JSXCodeBlock':
        inner = new Scope(scope, scope.fn);
        break;
      case 'CatchClause':
        inner = new Scope(scope, scope.fn);
        for (const id of patternNames(node.param)) inner.declare(id, 'catch');
        break;
      case 'JSXForExpression':
        inner = new Scope(scope, scope.fn);
        for (const d of node.left?.declarations ?? []) for (const id of patternNames(d.id)) inner.declare(id, 'item');
        if (node.index) inner.declare(node.index, 'index');
        break;
    }
    if (inner !== scope) scopeOf.set(node, inner);
    children(node, (c) => visit(c, inner));
  };
  children(program, (c) => visit(c, root));
  return { root, scopeOf };
}

/** Walks with the scope of each node (and the parent / key it hangs from). */
function walk(
  program: any,
  scopeOf: Map<any, Scope>,
  fn: (node: any, parent: any, key: string | null, scope: Scope) => boolean | void,
): void {
  const visit = (node: any, parent: any, key: string | null, scope: Scope): void => {
    const inner = scopeOf.get(node) ?? scope;
    if (fn(node, parent, key, inner) === false) return;
    children(node, (c, k) => visit(c, node, k, inner));
  };
  const root = scopeOf.get(program)!;
  children(program, (c, k) => visit(c, program, k, root));
}

// ---------------------------------------------------------------- rule 1 facts

const IMPURE_CALLS = new Map([
  ['Math.random', 'returns a new value on every call'],
  ['Date.now', 'returns a new value on every call'],
  ['Date', 'returns a new value on every call'],
  ['performance.now', 'returns a new value on every call'],
  ['crypto.randomUUID', 'returns a new value on every call'],
  ['crypto.getRandomValues', 'returns a new value on every call'],
  ['fetch', 'starts I/O during render'],
  ['setTimeout', 'schedules work during render'],
  ['setInterval', 'schedules work during render'],
  ['requestAnimationFrame', 'schedules work during render'],
  ['queueMicrotask', 'schedules work during render'],
  ['alert', 'blocks on I/O during render'],
  ['confirm', 'blocks on I/O during render'],
  ['prompt', 'blocks on I/O during render'],
]);
const IMPURE_PREFIXES = [
  ['console.', 'writes to the console during render'],
  ['localStorage.', 'reads or writes storage during render'],
  ['sessionStorage.', 'reads or writes storage during render'],
];
const MUTATING_METHODS = new Set([
  'push',
  'pop',
  'shift',
  'unshift',
  'splice',
  'sort',
  'reverse',
  'fill',
  'copyWithin',
  'set',
  'add',
  'delete',
  'clear',
]);
const UNTRACKED_GLOBALS = new Set([
  'window',
  'document',
  'location',
  'navigator',
  'history',
  'localStorage',
  'sessionStorage',
  'globalThis',
  'self',
]);

function impureCall(call: any, scope: Scope): string | null {
  const path = memberPath(call.callee);
  if (path === null) return null;
  const head = path.split('.')[0];
  if (scope.resolve(head)) return null; // a local named like a global
  if (IMPURE_CALLS.has(path)) return IMPURE_CALLS.get(path)!;
  for (const [p, why] of IMPURE_PREFIXES) if (path.startsWith(p)) return why;
  return null;
}

/** A call that mutates its receiver: `xs.push(…)`, `map.set(…)`, `xs.sort()` on an existing array. */
function mutatingCall(call: any): string | null {
  const callee = unwrap(call.callee);
  if (callee?.type !== 'MemberExpression' || callee.computed || callee.property?.type !== 'Identifier') return null;
  if (!MUTATING_METHODS.has(callee.property.name)) return null;
  const recv = unwrap(callee.object);
  // A fresh value (`[...xs].sort()`, `xs.slice().reverse()`, `new Set(xs).add(…)`) is the call's own.
  if (
    !recv ||
    recv.type === 'ArrayExpression' ||
    recv.type === 'CallExpression' ||
    recv.type === 'NewExpression' ||
    recv.type === 'ObjectExpression'
  )
    return null;
  return callee.property.name;
}

// ---------------------------------------------------------------- rule 4 facts

// The native driver's event classifier (host-runtime.js `events.classify`): `on<Name>` -> type.
const EVENT_ALIASES: Record<string, string> = { press: 'click', doubleclick: 'dblclick' };

const isNullishLiteral = (n: any): boolean =>
  (n?.type === 'Literal' && (n.value === null || n.value === false || n.value === true)) ||
  (n?.type === 'Identifier' && n.name === 'undefined') ||
  (n?.type === 'UnaryExpression' && n.operator === 'void');

/** A handler value that can be no function (`c ? f : undefined`, `c && f`). */
function maybeNullish(n: any): boolean {
  n = unwrap(n);
  if (!n) return false;
  if (isNullishLiteral(n)) return true;
  if (n.type === 'ConditionalExpression') return maybeNullish(n.consequent) || maybeNullish(n.alternate);
  if (n.type === 'LogicalExpression') return n.operator === '&&' || maybeNullish(n.right);
  return false;
}

/** A text hole that can yield a non-text value (`c && 'x'`, `c ? v : null`, `false`). */
function maybeNonText(n: any): boolean {
  n = unwrap(n);
  if (!n) return false;
  if (isNullishLiteral(n)) return true;
  if (n.type === 'ConditionalExpression') return maybeNonText(n.consequent) || maybeNonText(n.alternate);
  if (n.type === 'LogicalExpression') return n.operator === '&&' || maybeNonText(n.right);
  return false;
}

/**
 * Components declared at the top of the module: name -> { eventProps: Map(prop -> attribute) },
 * the props a host element of the body binds to an event as they are (`onClick={props.onPick}`,
 * or a destructured `onPick` without a default).
 */
function localComponents(program: any, isComponent: (el: any) => boolean) {
  const out = new Map<string, { eventProps: Map<string, any> }>();
  const add = (name: string | undefined, fn: any): void => {
    if (!name || !/^[A-Z]/.test(name) || !fn) return;
    const p = fn.params?.[0];
    const local = new Map<string, string>(); // destructured local name -> prop
    if (p?.type === 'ObjectPattern') {
      for (const q of p.properties) {
        if (q.type !== 'Property' || q.computed) continue;
        const key = q.key?.name ?? q.key?.value;
        if (q.value?.type === 'Identifier' && key) local.set(q.value.name, key);
      }
    }
    const pname = p?.type === 'Identifier' ? p.name : null;
    const eventProps = new Map<string, any>();
    const visit = (n: any): void => {
      if (!n || typeof n !== 'object') return;
      if (n.type === 'JSXElement' && !isComponent(n)) {
        for (const a of n.openingElement?.attributes ?? []) {
          const an = attrName(a);
          if (!an || !/^on[A-Z]/.test(an) || a.value?.type !== 'JSXExpressionContainer') continue;
          const v = unwrap(a.value.expression);
          let prop: string | null = null;
          if (
            v?.type === 'MemberExpression' &&
            !v.computed &&
            pname &&
            unwrap(v.object)?.type === 'Identifier' &&
            unwrap(v.object).name === pname
          )
            prop = v.property.name;
          else if (v?.type === 'Identifier' && local.has(v.name)) prop = local.get(v.name)!;
          if (prop && !eventProps.has(prop)) eventProps.set(prop, a);
        }
      }
      children(n, visit);
    };
    visit(fn.body);
    out.set(name, { eventProps });
  };
  for (let s of program.body ?? []) {
    if (s.type === 'ExportNamedDeclaration' || s.type === 'ExportDefaultDeclaration') s = s.declaration;
    if (!s) continue;
    if (s.type === 'FunctionDeclaration') add(s.id?.name, s);
    else if (s.type === 'VariableDeclaration')
      for (const d of s.declarations)
        if (d.id?.type === 'Identifier' && FUNCTION_TYPES.has(d.init?.type)) add(d.id.name, d.init);
  }
  return out;
}

// ---------------------------------------------------------------- checker

export interface AotFinding {
  rule: string;
  ruleNumber: number;
  severity: 'warning' | 'error';
  file: string;
  line: number;
  column: number;
  endLine: number;
  endColumn: number;
  message: string;
  why: string;
  fix: string;
  allowed?: boolean;
  reason?: string | null;
}

export interface AotProjectResult {
  files: number;
  findings: AotFinding[];
  allowed: AotFinding[];
  strict: boolean;
  off: string | null;
}

/**
 * Checks one .tsrx source. Returns findings
 * `{ rule, ruleNumber, severity, file, line, column, endLine, endColumn, message, why, fix, allowed?, reason? }`.
 */
export function checkSource(code: string, file = 'App.tsrx'): AotFinding[] {
  const parsed = parseSync(file, code, { lang: 'tsrx' });
  if (parsed.errors?.length) return []; // the compiler reports parse errors itself
  const program: any = parsed.program;
  const lineStarts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) lineStarts.push(i + 1);
  const pos = (offset: number): { line: number; column: number } => {
    let lo = 0,
      hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: offset - lineStarts[lo] + 1 };
  };
  const src = (n: any): string => code.slice(n.start, n.end);
  const { isComponent, isView } = classifyTags(program);
  const short = (n: any, max = 48): string => {
    const s = src(n).replace(/\s+/g, ' ');
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  };

  const { scopeOf } = buildScopes(program);
  const descriptorBindings = (() => {
    try {
      return descriptorChildrenBindings
        ? descriptorChildrenBindings(program, () => false)
        : localDescriptorChildrenBindings(program);
    } catch {
      return localDescriptorChildrenBindings(program);
    }
  })();

  // Writes to each binding, with the function scope they happen in.
  walk(program, scopeOf, (node, parent, key, scope) => {
    const targets =
      node.type === 'AssignmentExpression'
        ? patternNames(node.left.type === 'Identifier' ? node.left : node.left)
        : node.type === 'UpdateExpression' && node.argument.type === 'Identifier'
          ? [node.argument]
          : [];
    for (const id of targets) {
      const b = scope.resolve(id.name);
      if (b) b.writes.push({ fn: scope.fn, node });
    }
  });

  const findings: AotFinding[] = [];
  const seen = new Set<string>();
  const report = (rule: string, node: any, message: string, why: string, fix: string): void => {
    const k = `${rule}:${node.start}:${message}`;
    if (seen.has(k)) return;
    seen.add(k);
    const a = pos(node.start),
      b = pos(node.end);
    findings.push({
      rule,
      ruleNumber: RULES[rule].rule,
      severity: 'warning',
      file,
      line: a.line,
      column: a.column,
      endLine: b.line,
      endColumn: b.column,
      message,
      why,
      fix,
    });
  };

  // A local function's impurity, followed through further local calls (cached, cycle-safe).
  const fnImpurity = new Map<any, { node: any; what: string } | null>();
  const functionImpurity = (fn: any, fnScope: Scope): { node: any; what: string } | null => {
    if (fnImpurity.has(fn)) return fnImpurity.get(fn) ?? null;
    fnImpurity.set(fn, null);
    let found: { node: any; what: string } | null = null;
    const inner = scopeOf.get(fn) ?? fnScope;
    const visit = (n: any, scope: Scope): void => {
      if (found) return;
      const s = scopeOf.get(n) ?? scope;
      if (n !== fn && FUNCTION_TYPES.has(n.type)) return; // nested callbacks run later
      if (n.type === 'CallExpression') {
        const why = impureCall(n, s);
        if (why) {
          found = { node: n, what: `${short(n.callee)}()` };
          return;
        }
        const m = mutatingCall(n);
        const recv = m && unwrap(unwrap(n.callee).object);
        const rb = recv?.type === 'Identifier' ? s.resolve(recv.name) : null;
        if (m && (!rb || rb.scope.fn !== inner.fn)) {
          found = { node: n, what: `\`.${m}()\` on \`${short(recv)}\`` };
          return;
        }
        const callee = unwrap(n.callee);
        if (callee?.type === 'Identifier') {
          const b = s.resolve(callee.name);
          const target =
            b?.kind === 'function' ? b.init : FUNCTION_TYPES.has(b?.init?.type) && b?.kind === 'const' ? b.init : null;
          if (target) {
            const r = functionImpurity(target, b!.scope);
            if (r) {
              found = { node: n, what: `${callee.name}() → ${r.what}` };
              return;
            }
          }
        }
      }
      if (
        n.type === 'NewExpression' &&
        memberPath(n.callee) === 'Date' &&
        !s.resolve('Date') &&
        n.arguments.length === 0
      ) {
        found = { node: n, what: 'new Date()' };
        return;
      }
      if (n.type === 'AssignmentExpression' || n.type === 'UpdateExpression') {
        const t = n.type === 'AssignmentExpression' ? n.left : n.argument;
        const ids = t.type === 'Identifier' ? [t] : t.type === 'MemberExpression' ? [] : patternNames(t);
        for (const id of ids) {
          const b = s.resolve(id.name);
          if (!b || b.scope.fn !== inner.fn) {
            found = { node: n, what: `writes \`${id.name}\`` };
            return;
          }
        }
        if (t.type === 'MemberExpression') {
          const base = (() => {
            let o = t;
            while (o.type === 'MemberExpression') o = unwrap(o.object);
            return o;
          })();
          const b = base?.type === 'Identifier' ? s.resolve(base.name) : null;
          if (!b || b.scope.fn !== inner.fn) {
            found = { node: n, what: `writes \`${short(t)}\`` };
            return;
          }
        }
      }
      children(n, (c) => visit(c, s));
    };
    visit(fn.body ?? fn, inner);
    fnImpurity.set(fn, found);
    return found;
  };

  const RULE1_WHY =
    'the compiler trusts the values a template reads as its dependency facts: auto-memo skips the subtree and the per-binding patchers skip the binding when they are unchanged, so an impure or untracked read either shows stale output or forces the generic re-render path';

  /**
   * Rule 1 on one template-position expression. Does not enter JSX (the walk visits its own
   * positions) nor functions stored as values (handlers, callback props: they run later);
   * callbacks handed to a call (`xs.map(x => …)`) run during render and are checked.
   */
  const checkExpr = (
    expr: any,
    scope: Scope,
    { rule = 'aot-trackable-expression', where = 'template' }: { rule?: string; where?: string } = {},
  ): void => {
    const visit = (n: any, s: Scope, parent: any, key: string | null): void => {
      if (!n || typeof n !== 'object') return;
      if (JSX_TEMPLATE.has(n.type)) return;
      const inner = scopeOf.get(n) ?? s;
      if (FUNCTION_TYPES.has(n.type) && !(parent?.type === 'CallExpression' && key === 'arguments')) return;
      if (n.type === 'UnaryExpression' && n.operator === 'typeof') return;
      if (n.type === 'CallExpression') {
        const why = impureCall(n, inner);
        if (why)
          report(
            rule,
            n,
            `\`${short(n)}\` in a ${where} ${why}.`,
            RULE1_WHY,
            'compute it once outside the template (useState(() => …), useMemo, or an event handler / effect that stores it in state) and read that value here',
          );
        const m = mutatingCall(n);
        if (m)
          report(
            rule,
            n,
            `\`${short(n)}\` mutates \`${short(unwrap(unwrap(n.callee).object))}\` in a ${where}.`,
            RULE1_WHY,
            m === 'sort' || m === 'reverse'
              ? `use a copy: \`.to${m === 'sort' ? 'Sorted' : 'Reversed'}()\` or \`[...xs].${m}()\``
              : 'derive a new value instead of mutating (spread / concat / a new Map), or move the write into an event handler',
          );
        const callee = unwrap(n.callee);
        if (callee?.type === 'Identifier') {
          const b = inner.resolve(callee.name);
          const target =
            b?.kind === 'function' ? b.init : b?.kind === 'const' && FUNCTION_TYPES.has(b.init?.type) ? b.init : null;
          const r = target && functionImpurity(target, b!.scope);
          if (r)
            report(
              rule,
              n,
              `\`${callee.name}()\` is not pure: it ${r.what.startsWith('writes') ? r.what : 'calls ' + r.what} (line ${pos(r.node.start).line}).`,
              RULE1_WHY,
              `make \`${callee.name}\` pure (take what it reads as arguments, return a new value), or call it from an event handler / effect and keep the result in state`,
            );
        }
      }
      if (
        n.type === 'NewExpression' &&
        memberPath(n.callee) === 'Date' &&
        !inner.resolve('Date') &&
        n.arguments.length === 0
      ) {
        report(
          rule,
          n,
          `\`new Date()\` in a ${where} returns a new value on every render.`,
          RULE1_WHY,
          'keep the time in state (set from an effect or interval) and read that here',
        );
      }
      if (
        n.type === 'AssignmentExpression' ||
        n.type === 'UpdateExpression' ||
        (n.type === 'UnaryExpression' && n.operator === 'delete')
      ) {
        report(
          rule,
          n,
          `\`${short(n)}\` writes during render (in a ${where}).`,
          RULE1_WHY,
          'move the write into an event handler or effect; a template only reads',
        );
      }
      if (n.type === 'Identifier' && isReference(n, parent, key)) {
        const b = inner.resolve(n.name);
        if (!b && UNTRACKED_GLOBALS.has(n.name)) {
          report(
            rule,
            n,
            `\`${n.name}\` is read in a ${where}; nothing tracks changes to it.`,
            RULE1_WHY,
            'read it in an effect or event handler and keep the value in state (or a signal)',
          );
        } else if (b && (b.kind === 'let' || b.kind === 'var')) {
          const later = b.writes.filter((w) => w.fn !== b.scope.fn);
          const moduleLevel = b.scope.fn === b.scope && !b.scope.parent;
          if (later.length || (moduleLevel && b.writes.length)) {
            const w = (later[0] ?? b.writes[0]).node;
            report(
              rule,
              n,
              `\`${n.name}\` is a \`${b.kind}\` that is reassigned ${moduleLevel ? 'outside render' : 'in a callback'} (line ${pos(w.start).line}); the template does not re-render when it changes.`,
              RULE1_WHY,
              `keep \`${n.name}\` in state (useState / useReducer) or a signal, or derive it with \`const\` during render`,
            );
          }
        }
      }
      children(n, (c, k) => visit(c, inner, n, k));
    };
    visit(expr, scope, null, null);
  };

  /** Rule 3: a JSX value in a child hole (`{c && <X/>}`, `{xs.map(x => <X/>)}`) -> kind or null. */
  const holeTemplate = (expr: any): 'value' | 'conditional' | 'list' | null => {
    const n = unwrap(expr);
    if (!n) return null;
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') return 'value';
    if (n.type === 'LogicalExpression') return holeTemplate(n.right) || holeTemplate(n.left) ? 'conditional' : null;
    if (n.type === 'ConditionalExpression')
      return holeTemplate(n.consequent) || holeTemplate(n.alternate) ? 'conditional' : null;
    if (n.type === 'ArrayExpression')
      return n.elements.some((e: any) => e && holeTemplate(e.type === 'SpreadElement' ? e.argument : e))
        ? 'list'
        : null;
    if (n.type === 'CallExpression') {
      const fn = n.arguments.find((a: any) => FUNCTION_TYPES.has(a.type));
      if (!fn) return null;
      if (fn.body?.type !== 'BlockStatement') return holeTemplate(fn.body) ? 'list' : null;
      let hit = false;
      const visit = (s: any): void => {
        if (hit || !s || typeof s !== 'object') return;
        if (s !== fn && FUNCTION_TYPES.has(s.type)) return;
        if (s.type === 'ReturnStatement' && holeTemplate(s.argument)) {
          hit = true;
          return;
        }
        children(s, visit);
      };
      visit(fn.body);
      return hit ? 'list' : null;
    }
    return null;
  };

  /** The row key of a `@for`: the header `key …` or a `key` attribute on the row's root element. */
  const forKey = (node: any): { expr: any; at: any; rowRoot?: any } | null => {
    if (node.key) return { expr: node.key, at: node.key };
    const root = (node.body?.body ?? []).find((s: any) => s.type === 'JSXElement');
    const attr = root?.openingElement?.attributes?.find((a: any) => attrName(a) === 'key');
    if (attr?.value == null) return null;
    const expr = attr.value.type === 'JSXExpressionContainer' ? attr.value.expression : attr.value;
    return expr && expr.type !== 'JSXEmptyExpression' ? { expr, at: attr, rowRoot: root } : null;
  };
  const rowRootKeys = new WeakSet<any>();

  const RULE3_PROPS_WHY =
    'a host element with a spread, a `key`, a `children` prop or a repeated prop compiles to an ordered props object (compileHostElementAst: needsOrderedProps -> propsSlot) that is rebuilt and diffed as a whole on every render, instead of static plan props plus one compiled patcher per binding';

  walk(program, scopeOf, (node, parent, key, scope) => {
    switch (node.type) {
      case 'JSXForExpression': {
        checkExpr(node.right, scope, { where: '@for collection' });
        const k = forKey(node);
        const inner = scopeOf.get(node) ?? scope;
        if (!k) {
          report(
            'aot-for-key',
            node,
            '`@for` has no `key`.',
            'without a key the compiler synthesizes a positional key: inserting, removing or reordering items re-renders every row after the change instead of moving the keyed rows, and row memo cannot follow an item to its new position',
            `add a key from the item's identity: \`@for (${short(node.left)} of ${short(node.right, 32)}; key ${patternNames(node.left?.declarations?.[0]?.id)[0]?.name ?? 'item'}.id)\``,
          );
        } else {
          if (k.rowRoot) rowRootKeys.add(k.at);
          const expr = unwrap(k.expr);
          const reads: any[] = [];
          const collect = (n: any, p: any, kk: string | null): void => {
            if (!n || typeof n !== 'object' || FUNCTION_TYPES.has(n.type)) return;
            if (n.type === 'Identifier' && isReference(n, p, kk)) reads.push(n);
            children(n, (c, k2) => collect(c, n, k2));
          };
          collect(expr, null, null);
          const indexRead =
            node.index && reads.find((r) => r.name === node.index.name && inner.resolve(r.name)?.kind === 'index');
          if (indexRead) {
            report(
              'aot-for-key',
              k.at,
              `\`@for\` is keyed by its index \`${node.index.name}\`.`,
              "an index key is a positional key: after an insert, remove or move every later row gets another item's key, so rows are re-rendered (and their state and focus stay with the position, not the item)",
              `key by the item's identity instead, e.g. \`key ${patternNames(node.left?.declarations?.[0]?.id)[0]?.name ?? 'item'}.id\``,
            );
          } else if (
            expr &&
            (expr.type === 'Literal' || (expr.type === 'TemplateLiteral' && expr.expressions.length === 0))
          ) {
            report(
              'aot-for-key',
              k.at,
              `\`@for\` key \`${short(expr)}\` is the same for every row.`,
              'duplicate keys make the keyed reconcile treat every row as the same item: rows are re-created instead of moved',
              'key by something that is unique per item, e.g. its id',
            );
          } else if (
            reads.length &&
            reads.every((r) => {
              const b = inner.resolve(r.name);
              return b && b.kind !== 'item' && b.kind !== 'index' && b.scope !== inner;
            })
          ) {
            report(
              'aot-for-key',
              k.at,
              `\`@for\` key \`${short(expr)}\` does not read the item.`,
              'a key that does not depend on the item is the same for every row, so the keyed reconcile cannot tell rows apart',
              'derive the key from the item (its id or another unique field)',
            );
          }
          checkExpr(k.expr, inner, { rule: 'aot-for-key', where: '@for key' });
        }
        break;
      }
      case 'JSXIfExpression': {
        checkExpr(node.test, scope, { where: '@if condition' });
        for (let alt = node.alternate; alt?.type === 'IfStatement'; alt = alt.alternate)
          checkExpr(alt.test, scope, { where: '@else if condition' });
        break;
      }
      case 'JSXSwitchExpression': {
        checkExpr(node.discriminant, scope, { where: '@switch value' });
        for (const c of node.cases ?? []) if (c.test) checkExpr(c.test, scope, { where: '@case value' });
        break;
      }
      case 'JSXElement': {
        const open = node.openingElement;
        if (open?.name?.type === 'JSXExpressionContainer') {
          report(
            'aot-control-flow',
            open,
            `dynamic tag \`<{${short(open.name.expression, 32)}}>\`.`,
            'a dynamic tag is compiled like a component (isComponentElement): the element type is only known at runtime, so it is created through the generic component descriptor path and reconciled by type, with no static template program for it',
            "branch on the value with `@switch` / `@if` and write each tag statically (`@switch (kind) { @case 'a': { <a …/> } … }`)",
          );
          checkExpr(open.name.expression, scope, { where: 'dynamic tag' });
        }
        const host = !isComponent(node);
        const attrs = open?.attributes ?? [];
        const names = new Map<string, any>();
        for (const a of attrs) {
          if (a.type === 'JSXSpreadAttribute') {
            checkExpr(a.argument, scope, { where: 'spread' });
            if (host)
              report(
                'aot-control-flow',
                a,
                `spread \`{...${short(a.argument, 32)}}\` on host <${jsxName(node)}>.`,
                RULE3_PROPS_WHY,
                'write the props out (`class={p.class} onClick={p.onClick}`); spreading into a component is fine',
              );
            continue;
          }
          const name = attrName(a);
          if (name === null) continue;
          if (host && ((name === 'key' && !rowRootKeys.has(a)) || name === 'children')) {
            report(
              'aot-control-flow',
              a,
              `\`${name}\` prop on host <${jsxName(node)}>.`,
              RULE3_PROPS_WHY,
              name === 'key'
                ? 'move the key to the `@for` header (`@for (…; key …)`), or wrap the element in a keyed `@for` / `@if`'
                : 'write the children as markup between the tags',
            );
          }
          const canon = name === 'className' ? 'class' : name;
          if ((host || isView(node)) && names.has(canon))
            report(
              'aot-control-flow',
              a,
              `\`${name}\` is set twice on <${src(open.name)}>.`,
              RULE3_PROPS_WHY,
              'keep one of them',
            );
          names.set(canon, a);
          if (/^on[A-Z]/.test(name) || name === 'ref' || name.startsWith('on:')) continue; // handlers run later
          if (a.value?.type === 'JSXExpressionContainer' && a.value.expression?.type !== 'JSXEmptyExpression')
            checkExpr(a.value.expression, scope, { where: `\`${name}\` prop` });
        }
        const tag = open?.name?.type === 'JSXIdentifier' ? open.name.name : null;
        if (
          tag &&
          descriptorBindings.has(tag) &&
          (node.children ?? []).some((c: any) => c.type !== 'JSXText' || c.value.trim())
        ) {
          report(
            'aot-control-flow',
            node,
            `<${tag}> takes descriptor children.`,
            `the children of <${tag}> (descriptorChildren / ReactCompat) are lowered to element descriptors, not compiled template bodies, so they mount and update through the generic reconcile`,
            'keep descriptor children to the boundary that needs them; render ordinary markup outside it',
          );
        }
        break;
      }
      case 'JSXExpressionContainer': {
        if (parent?.type === 'JSXAttribute' || key === 'name' || node.expression?.type === 'JSXEmptyExpression') break;
        const e = unwrap(node.expression);
        if (e?.type === 'ArrowFunctionExpression' && e.body?.type === 'JSXCodeBlock') break; // `{() => @{ … }}` scoped block
        checkExpr(node.expression, scope, { where: 'child expression' });
        const kind = holeTemplate(node.expression);
        if (kind === 'conditional')
          report(
            'aot-control-flow',
            node,
            `JSX chosen by an expression: \`{${short(node.expression, 40)}}\`.`,
            'a child hole that yields JSX is a renderable value: the runtime compares and re-mounts whatever value comes back (generic materialize / reconcile) instead of switching between the compiled arms of an `@if` plan',
            '`@if (cond) { <A/> } @else { <B/> }`',
          );
        else if (kind === 'list')
          report(
            'aot-control-flow',
            node,
            `list built by an expression: \`{${short(node.expression, 40)}}\`.`,
            'an array of JSX in a child hole is reconciled at runtime as a generic list of values: no keyed `@for` plan, no row memo, no template program for the rows',
            '`@for (const item of items; key item.id) { <Row … /> }`',
          );
        else if (kind === 'value')
          report(
            'aot-control-flow',
            node,
            'JSX wrapped in braces in a child position.',
            'braced JSX in a child hole is a renderable value mounted at runtime instead of part of the parent template',
            'remove the braces and write the markup directly',
          );
        break;
      }
    }
  });

  // Web-only markup (`@if (WEB)` with `const WEB = import.meta.env.BAKE_TARGET === 'web'`) is
  // dropped from native bundles, so rules 4 and 5 (native fast path) skip it.
  const webOnly: [number, number][] = [];
  const targetGuard = (test: any, scope: Scope, depth = 0): 'web' | 'native' | null => {
    test = unwrap(test);
    if (!test || depth > 4) return null;
    if (test.type === 'UnaryExpression' && test.operator === '!') {
      const g = targetGuard(test.argument, scope, depth + 1);
      return g ? (g === 'web' ? 'native' : 'web') : null;
    }
    if (test.type === 'Identifier') {
      const b = scope.resolve(test.name);
      return b?.kind === 'const' && b.init ? targetGuard(b.init, b.scope, depth + 1) : null;
    }
    if (test.type === 'BinaryExpression' && ['===', '!==', '==', '!='].includes(test.operator)) {
      const env = (n: any): boolean => src(unwrap(n)).replace(/\s+/g, '') === 'import.meta.env.BAKE_TARGET';
      const [m, lit] = env(test.left) ? [test.left, test.right] : [test.right, test.left];
      if (!env(m) || unwrap(lit)?.type !== 'Literal') return null;
      return (unwrap(lit).value === 'web') === test.operator.startsWith('=') ? 'web' : 'native';
    }
    return null;
  };
  walk(program, scopeOf, (node, parent, key, scope) => {
    if (node.type !== 'JSXIfExpression') return;
    const g = targetGuard(node.test, scope);
    const branch = g === 'web' ? node.consequent : g === 'native' ? node.alternate : null;
    if (branch) webOnly.push([branch.start, branch.end]);
  });
  const nativeReport = (rule: string, node: any, message: string, why: string, fix: string): void => {
    if (!webOnly.some(([a, b]) => node.start >= a && node.end <= b)) report(rule, node, message, why, fix);
  };

  // ---------------------------------------------------------------- rule 4: template programs
  const components = localComponents(program, isComponent);
  const RULE4 = 'aot-template-program';
  const RUN =
    "a `@for` whose rows are one static host plan mounts all of them with one `mount-template-run` (one program, the rows' slot values in one array, contiguous ids)";
  const why4 = (what: string, fallback: 'mount' | 'create'): string =>
    `${RUN}; ${what}, so ${fallback === 'mount' ? 'every row mounts on its own (one `mount-template` per row, the program re-sent and re-prepared each time)' : 'the rows fall back to plain `create` / `insert` per node (and any template inside a row mounts on its own)'}`;

  /** Rule 4 on one `@for` row body: one finding per reason per row (with the count of repeats). */
  const checkRow = (forNode: any): void => {
    const seen = new Map<string, { f: AotFinding; more: number }>();
    const once = (rule: string, node: any, message: string, why: string, fix: string): void => {
      const kind = message.replace(/`[^`]*`|<[^>]*>|\(line \d+\)/g, '');
      const prior = seen.get(kind);
      if (prior) {
        prior.more++;
        return;
      }
      const n = findings.length;
      nativeReport(rule, node, message, why, fix);
      if (findings.length > n) seen.set(kind, { f: findings[n], more: 0 });
    };
    checkRowBody(forNode, once);
    for (const { f, more } of seen.values())
      if (more) f.message = f.message.replace(/\.$/, ` (and ${more} more in this row).`);
  };
  const checkRowBody = (
    forNode: any,
    report: (rule: string, node: any, message: string, why: string, fix: string) => void,
  ): void => {
    const body = (forNode.body?.body ?? []).filter((s: any) => !(s.type === 'JSXText' && !s.value.trim()));
    if (body.length !== 1 || body[0].type !== 'JSXElement') {
      const at = body.find((s: any) => s.type === 'JSXFragment' || JSX_TEMPLATE.has(s.type)) ?? forNode;
      if (body.length === 0) return;
      report(
        RULE4,
        at,
        at.type === 'JSXFragment'
          ? 'the `@for` row is a fragment, not one element.'
          : 'the `@for` row is not a single element.',
        why4('a fragment or control flow at the row root is a range, not a host plan', 'create'),
        'wrap the row in one element: `@for (…) { <div class="row">…</div> }`',
      );
      return;
    }
    const root = body[0];
    if (isComponent(root)) {
      // A component row runs its body per row; it collapses when that body is a host plan
      // whose event props are always functions.
      const comp = components.get(jsxName(root)!);
      if (!comp) return;
      const passed = new Set((root.openingElement?.attributes ?? []).map(attrName).filter(Boolean));
      if ((root.openingElement?.attributes ?? []).some((a: any) => a.type === 'JSXSpreadAttribute')) return;
      for (const [prop, site] of comp.eventProps) {
        if (passed.has(prop)) continue;
        report(
          RULE4,
          root,
          `<${jsxName(root)}> binds \`${prop}\` to an event (line ${pos(site.start).line}) but this row does not pass it.`,
          why4(
            `an event prop bound to \`undefined\` makes the runtime reject the row's program (a listener slot with no function)`,
            'mount',
          ),
          `pass \`${prop}\` here, or default it inside ${jsxName(root)} (\`${attrName(site)}={props.${prop} ?? noop}\` with a module-level \`const noop = () => {}\`)`,
        );
      }
      return;
    }
    const visit = (el: any, isRoot: boolean): void => {
      const types = new Map<string, string>();
      for (const a of el.openingElement?.attributes ?? []) {
        const name = attrName(a);
        if (name === 'ref') {
          report(
            RULE4,
            a,
            `\`ref\` on <${jsxName(el) ?? '?'}> inside a \`@for\` row.`,
            why4('a host with a `ref` is not part of a template program (the plan keeps refs out)', 'create'),
            'drop the `ref` from the row: put it on the list container, or read the element from the event (`e.currentTarget`) in the handler',
          );
          continue;
        }
        if (!name || !/^on[A-Z]/.test(name)) continue;
        const raw = name.slice(2).toLowerCase();
        const type = EVENT_ALIASES[raw] ?? raw;
        if (types.has(type) && types.get(type) !== name) {
          report(
            RULE4,
            a,
            `\`${types.get(type)}\` and \`${name}\` are both \`${type}\` handlers on <${jsxName(el)}>.`,
            why4('one node can carry one listener per event type in a template program', 'mount'),
            `use one handler for \`${type}\` (merge \`${name}\` into \`${types.get(type)}\`)`,
          );
        }
        types.set(type, types.get(type) ?? name);
        const v = a.value?.type === 'JSXExpressionContainer' ? unwrap(a.value.expression) : null;
        if (v && maybeNullish(v)) {
          report(
            RULE4,
            a,
            `\`${name}={${short(v, 40)}}\` can be no function.`,
            why4(
              'a row whose handler is `undefined` / `null` / `false` is rejected by the template program (and breaks the run for the rows around it)',
              'mount',
            ),
            `always pass a function: \`${name}={${v.type === 'ConditionalExpression' ? short(v.test, 24) + ' ? … : noop' : 'cond ? fn : noop'}}\` (a module-level \`const noop = () => {}\`), or test the condition inside the handler`,
          );
        }
      }
      for (const c of el.children ?? []) {
        if (c.type === 'JSXText') continue;
        if (c.type === 'JSXElement') {
          if (isComponent(c)) {
            report(
              RULE4,
              c.openingElement,
              `component <${short(c.openingElement.name, 32)}> inside a \`@for\` row.`,
              why4('a component inside a row is a separate owner, so the row is not one host plan', 'create'),
              `make the component the row itself (\`@for (…) { <${jsxName(c) ?? 'Row'} … /> }\` with the row's markup inside it), or inline its markup in the row`,
            );
            continue;
          }
          visit(c, false);
          continue;
        }
        if (
          c.type === 'JSXIfExpression' ||
          c.type === 'JSXForExpression' ||
          c.type === 'JSXSwitchExpression' ||
          c.type === 'JSXTryExpression'
        ) {
          const kw = (
            {
              JSXIfExpression: '@if',
              JSXForExpression: '@for',
              JSXSwitchExpression: '@switch',
              JSXTryExpression: '@try',
            } as Record<string, string>
          )[c.type];
          report(
            RULE4,
            c,
            `\`${kw}\` inside a \`@for\` row.`,
            why4(`\`${kw}\` makes part of the row a range whose shape changes per row`, 'create'),
            kw === '@for'
              ? 'render the inner list as its own `@for` outside the row, or make the row a component'
              : "keep the row one shape: bind the difference (`class={c ? 'x on' : 'x'}`, a text ternary) instead of switching markup, or move the branch out of the row",
          );
          continue;
        }
        if (c.type === 'JSXExpressionContainer') {
          const e = unwrap(c.expression);
          if (!e || e.type === 'JSXEmptyExpression' || holeTemplate(e)) continue; // JSX values: rule 3
          if (maybeNonText(e)) {
            report(
              RULE4,
              c,
              `the text hole \`{${short(e, 40)}}\` can be a non-text value.`,
              why4(
                'a template slot holds text; a row whose hole is `false` / `null` / `undefined` cannot use the program',
                'create',
              ),
              `make the hole always text: ${e.type === 'LogicalExpression' && e.operator === '&&' ? `\`{${short(e.left, 24)} ? ${short(e.right, 20)} : ''}\`` : "`{cond ? value : ''}`"}`,
            );
          }
        }
      }
    };
    visit(root, true);
  };

  // ---------------------------------------------------------------- rule 5: static styling
  const RULE5 = 'aot-static-style';
  const CLASS_WHY =
    'the class tokens of a node are what selectors match: a class that is a literal or one of a few literals is a finite set the build can resolve ahead of time, and identical rows share one computed style; a class string assembled from data is an unbounded set, so it is only known at runtime and each new string is split and matched through the full runtime cascade';
  const STYLE_WHY =
    'the build sees an inline style through its literal keys (the native fail-closed check hands them to bake-css-lint; the compiler keeps one binding per key); a computed key, a spread or style text assembled at runtime hides the properties from both, so they are only parsed and resolved at runtime, on every change';

  /** Is `n` (a class value) a finite literal set? Returns the first free-form leaf, or null. */
  const freeFormClass = (n: any, scope: Scope, narrowed: Set<string>, inConcat: boolean, depth = 0): any => {
    n = unwrap(n);
    if (!n || depth > 12) return null;
    switch (n.type) {
      case 'Literal':
        return null;
      case 'TemplateLiteral':
        for (const e of n.expressions) {
          const bad = freeFormClass(e, scope, narrowed, true, depth + 1);
          if (bad) return bad;
        }
        return null;
      case 'ConditionalExpression':
        return (
          freeFormClass(
            n.consequent,
            scope,
            new Set([...narrowed, ...narrowedBy(n.test, true)]),
            inConcat,
            depth + 1,
          ) ?? freeFormClass(n.alternate, scope, narrowed, inConcat, depth + 1)
        );
      case 'LogicalExpression':
        if (n.operator === '&&')
          return freeFormClass(
            n.right,
            scope,
            new Set([...narrowed, ...narrowedBy(n.left, true)]),
            inConcat,
            depth + 1,
          );
        return (
          freeFormClass(n.left, scope, narrowed, inConcat, depth + 1) ??
          freeFormClass(n.right, scope, narrowed, inConcat, depth + 1)
        );
      case 'BinaryExpression':
        if (n.operator !== '+') return null; // a number / boolean: normalizeClass drops it
        return (
          freeFormClass(n.left, scope, narrowed, true, depth + 1) ??
          freeFormClass(n.right, scope, narrowed, true, depth + 1)
        );
      case 'ArrayExpression':
        for (const e of n.elements) {
          if (!e) continue;
          const bad = freeFormClass(e.type === 'SpreadElement' ? e.argument : e, scope, narrowed, inConcat, depth + 1);
          if (bad) return bad;
        }
        return null;
      case 'ObjectExpression':
        for (const p of n.properties)
          if (p.type === 'SpreadElement' || (p.computed && unwrap(p.key)?.type !== 'Literal')) return p;
        return null;
      case 'CallExpression': {
        const callee = unwrap(n.callee);
        const m = callee?.type === 'MemberExpression' && !callee.computed ? callee.property?.name : null;
        if (m === 'join' || m === 'concat') return n;
        return inConcat ? n : null;
      }
      case 'Identifier':
      case 'MemberExpression': {
        const path = memberPath(n);
        if (path !== null && narrowed.has(path)) return null;
        // A const whose value is a finite class form, or a token map lookup (`TONE[kind]`).
        const base = n.type === 'Identifier' ? n : null;
        const b = base ? scope.resolve(base.name) : null;
        if (b?.kind === 'const' && b.init && !FUNCTION_TYPES.has(b.init.type)) {
          return freeFormClass(b.init, b.scope, narrowed, inConcat, depth + 1) ? n : null;
        }
        if (n.type === 'MemberExpression' && n.computed) {
          const obj = unwrap(n.object);
          const ob = obj?.type === 'Identifier' ? scope.resolve(obj.name) : null;
          if (
            ob?.kind === 'const' &&
            unwrap(ob.init)?.type === 'ObjectExpression' &&
            unwrap(ob.init).properties.every(
              (p: any) => p.type === 'Property' && !freeFormClass(p.value, ob.scope, new Set(), true, depth + 1),
            )
          )
            return null;
        }
        if (!inConcat) return null; // a value passed through as a whole (`class={props.class}`)
        const last = n.type === 'Identifier' ? n.name : (n.property?.name ?? '');
        if (!n.computed && /^(class|className)$|Class$/.test(last)) return null; // caller's class, passed through
        return n;
      }
      default:
        return inConcat ? n : null;
    }
  };

  /** Paths a test pins to literals when true (`x === 'a' || x === 'b'` pins `x`). */
  function narrowedBy(test: any, when: boolean): string[] {
    test = unwrap(test);
    if (!test) return [];
    if (test.type === 'BinaryExpression' && (test.operator === '===' || test.operator === '==') && when) {
      const l = unwrap(test.left),
        r = unwrap(test.right);
      if (r?.type === 'Literal' && memberPath(l)) return [memberPath(l)!];
      if (l?.type === 'Literal' && memberPath(r)) return [memberPath(r)!];
      return [];
    }
    if (test.type === 'LogicalExpression' && test.operator === '||' && when) {
      const a = new Set(narrowedBy(test.left, true));
      return narrowedBy(test.right, true).filter((p) => a.has(p));
    }
    if (test.type === 'LogicalExpression' && test.operator === '&&' && when)
      return [...narrowedBy(test.left, true), ...narrowedBy(test.right, true)];
    return [];
  }

  /** A style value: a computed key / spread in an object, or text assembled at runtime. */
  const dynamicStyle = (n: any, depth = 0): { node: any; what: string } | null => {
    n = unwrap(n);
    if (!n || depth > 8) return null;
    if (n.type === 'ObjectExpression') {
      for (const p of n.properties) {
        if (p.type === 'SpreadElement')
          return { node: p, what: `spread \`{...${short(p.argument, 24)}}\` in a style object` };
        if (p.computed && unwrap(p.key)?.type !== 'Literal')
          return { node: p, what: `computed style key \`[${short(p.key, 24)}]\`` };
      }
      return null;
    }
    if (n.type === 'ConditionalExpression')
      return dynamicStyle(n.consequent, depth + 1) ?? dynamicStyle(n.alternate, depth + 1);
    if (n.type === 'LogicalExpression') return dynamicStyle(n.left, depth + 1) ?? dynamicStyle(n.right, depth + 1);
    if (
      (n.type === 'TemplateLiteral' && n.expressions.length) ||
      (n.type === 'BinaryExpression' && n.operator === '+')
    ) {
      return { node: n, what: `style text built at runtime (\`${short(n, 40)}\`)` };
    }
    return null;
  };

  walk(program, scopeOf, (node, parent, key, scope) => {
    if (node.type === 'JSXForExpression') checkRow(node);
    if (node.type !== 'JSXElement' || isComponent(node)) return;
    for (const a of node.openingElement?.attributes ?? []) {
      const name = attrName(a);
      if (name !== 'class' && name !== 'className' && name !== 'style') continue;
      if (a.value?.type !== 'JSXExpressionContainer' || a.value.expression?.type === 'JSXEmptyExpression') continue;
      const v = a.value.expression;
      if (name === 'style') {
        const d = dynamicStyle(v);
        if (d)
          nativeReport(
            RULE5,
            d.node,
            `${d.what} on <${jsxName(node)}>.`,
            STYLE_WHY,
            "write the style as an object with literal keys (`style={{ width: w + 'px' }}`; values may be dynamic), one property per key",
          );
        continue;
      }
      const bad = freeFormClass(v, scope, new Set(), false);
      if (bad) {
        const whole = bad.start === unwrap(v)?.start && bad.end === unwrap(v)?.end;
        nativeReport(
          RULE5,
          bad,
          whole
            ? `\`${name}\` on <${jsxName(node)}> is a string built at runtime: \`${short(v, 56)}\`.`
            : `\`${name}\` on <${jsxName(node)}> is built from \`${short(bad, 32)}\`: \`${short(v, 56)}\`.`,
          CLASS_WHY,
          "choose between whole literal class strings (`c ? 'tab at-a' : 'tab at-b'`), or look them up in a token map (`const AT = { a: 'tab at-a', b: 'tab at-b' }` and `class={AT[key]}`); keep the varying value in a `style` property if it is continuous",
        );
      }
    }
  });

  // ---------------------------------------------------------------- rule 6: signals
  const RULE6 = 'aot-signals';
  const READ_WHY =
    'a signal handle bound in markup (`{count$}`, `class={tone$}`) is a binding: a change sends one `update` for that node and no component renders; `.get()` during render subscribes the whole component instead, so every change re-runs it, re-diffs its plan and re-sends what changed';
  const factories = new Set<string>();
  for (const s of program.body ?? []) {
    if (s.type !== 'ImportDeclaration' || !/^octane\/signals(\/|$)/.test(s.source.value)) continue;
    for (const sp of s.specifiers ?? []) {
      const imported = sp.imported?.name ?? sp.imported?.value;
      if (imported === 'signal$' || imported === 'derived$') factories.add(sp.local.name);
    }
  }
  const isHandle = (n: any, scope: Scope): boolean => {
    n = unwrap(n);
    if (n?.type === 'Identifier') {
      if (n.name.endsWith('$')) return true;
      const b = scope.resolve(n.name);
      const init = unwrap(b?.init);
      return (
        b?.kind === 'const' &&
        init?.type === 'CallExpression' &&
        unwrap(init.callee)?.type === 'Identifier' &&
        factories.has(unwrap(init.callee).name)
      );
    }
    return n?.type === 'MemberExpression' && !n.computed && n.property?.name?.endsWith('$');
  };
  const isRead = (n: any, scope: Scope): boolean => {
    n = unwrap(n);
    const callee = n?.type === 'CallExpression' ? unwrap(n.callee) : null;
    return (
      callee?.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property?.name === 'get' &&
      n.arguments.length === 0 &&
      isHandle(callee.object, scope)
    );
  };
  /** The first signal read in an expression (not inside functions it stores), or null. */
  const firstRead = (expr: any, scope: Scope): any => {
    let hit: any = null;
    const visit = (n: any, parent: any, key: string | null): void => {
      if (hit || !n || typeof n !== 'object' || JSX_TEMPLATE.has(n.type)) return;
      if (FUNCTION_TYPES.has(n.type) && !(parent?.type === 'CallExpression' && key === 'arguments')) return;
      if (n.type === 'CallExpression' && isRead(n, scope)) {
        hit = n;
        return;
      }
      children(n, (c, k) => visit(c, n, k));
    };
    visit(expr, null, null);
    return hit;
  };
  const moduleHandle = (read: any, scope: Scope): string | null => {
    const h = unwrap(unwrap(read.callee).object);
    const b = h?.type === 'Identifier' ? scope.resolve(h.name) : null;
    return b && b.scope === b.scope.fn && !b.scope.parent ? h.name : null;
  };
  const deriveFix = (read: any, scope: Scope, expr: any, bindAs: (h: string) => string): string => {
    const h = short(unwrap(read.callee).object, 24);
    if (unwrap(expr) === unwrap(read) || (unwrap(expr)?.start === read.start && unwrap(expr)?.end === read.end))
      return `bind the handle itself: \`${bindAs(h)}\``;
    const name = moduleHandle(read, scope);
    return name
      ? `derive the value once and bind the handle: \`const ${name.replace(/\$$/, '')}Text$ = derived$(() => …${name}.get()…)\` at module scope, then \`${bindAs(name.replace(/\$$/, '') + 'Text$')}\``
      : `derive the value next to where \`${h}\` is created (\`derived$(() => …)\`) and bind that handle: \`${bindAs('value$')}\``;
  };

  // Components: functions whose body is a template (`function C() @{ … }`).
  const componentBodies: any[] = [];
  walk(program, scopeOf, (node) => {
    if (FUNCTION_TYPES.has(node.type) && node.body?.type === 'JSXCodeBlock') componentBodies.push(node);
  });

  // Where a template expression sits: 'text' (a child hole), 'prop' (a host prop that is not a
  // handler), 'event', or null (control flow, keys, component props: places a binding cannot go).
  const site = (parent: any, key: string | null, grand: any): 'text' | 'prop' | 'event' | null => {
    if (parent?.type === 'JSXAttribute') {
      const owner = grand; // the opening element
      const name = attrName(parent);
      if (!owner || owner.type !== 'JSXOpeningElement' || isComponent({ openingElement: owner })) return null;
      return /^on[A-Z]/.test(name ?? '') ? 'event' : name === 'ref' || name === 'key' ? null : 'prop';
    }
    return key === 'children' && (parent?.type === 'JSXElement' || parent?.type === 'JSXFragment') ? 'text' : null;
  };

  // Template positions: direct reads and handles passed as handlers.
  const containers: { node: any; where: 'text' | 'prop' | 'event' | null; attr: string | null; scope: Scope }[] = [];
  {
    const visit = (n: any, parent: any, key: string | null, grand: any, scope: Scope): void => {
      if (!n || typeof n !== 'object') return;
      const s = scopeOf.get(n) ?? scope;
      if (n.type === 'JSXExpressionContainer' && n.expression?.type !== 'JSXEmptyExpression')
        containers.push({
          node: n,
          where: site(parent, key, grand),
          attr: parent?.type === 'JSXAttribute' ? attrName(parent) : null,
          scope: s,
        });
      children(n, (c, k) => visit(c, n, k, parent, s));
    };
    visit(program, null, null, null, scopeOf.get(program)!);
  }
  for (const { node, where, attr, scope } of containers) {
    const e = node.expression;
    if (where === 'event' && isHandle(e, scope)) {
      nativeReport(
        RULE6,
        node,
        `the signal handle \`${short(e, 24)}\` is passed as the \`${attr}\` handler.`,
        'a host event handler is a function the runtime calls; a handle is a value container, so the listener has nothing to call (the universal runtime rejects it)',
        `read the handle in a function: \`${attr}={(event) => ${short(e, 24)}.get()(event)}\``,
      );
      continue;
    }
    if (where !== 'text' && where !== 'prop') continue;
    const read = firstRead(e, scope);
    if (!read) continue;
    const bindAs = (h: string): string => (where === 'text' ? `{${h}}` : `${attr}={${h}}`);
    nativeReport(
      RULE6,
      read,
      `\`${short(read, 32)}\` reads a signal during render, in ${where === 'text' ? 'a text hole' : `the \`${attr}\` prop`}.`,
      READ_WHY,
      deriveFix(read, scope, e, bindAs),
    );
  }

  // Render-body code: signals created during render, and reads kept in a `const` that only
  // reaches text holes and host props.
  for (const fn of componentBodies) {
    const block = fn.body;
    const bodyScope = (scopeOf.get(block) ?? scopeOf.get(fn))!;
    for (const stmt of block.body ?? []) {
      const visit = (n: any, parent: any, key: string | null): void => {
        if (!n || typeof n !== 'object' || JSX_TEMPLATE.has(n.type)) return;
        if (FUNCTION_TYPES.has(n.type)) return; // handlers and effects run later
        if (
          n.type === 'CallExpression' &&
          unwrap(n.callee)?.type === 'Identifier' &&
          factories.has(unwrap(n.callee).name)
        ) {
          const f = unwrap(n.callee).name;
          nativeReport(
            RULE6,
            n,
            `\`${short(n, 40)}\` creates a signal during render.`,
            'each render creates a new handle: bindings made from the last one stop updating and the value starts over, so the component falls back to rendering what it shows',
            `create it once at module scope (\`const x$ = ${f}(…)\`, with a \`key\` when there is one per item), or with \`useSignal$\` / \`createScope\` where your octane provides them`,
          );
        }
        children(n, (c, k) => visit(c, n, k));
      };
      visit(stmt, null, null);
      if (stmt.type !== 'VariableDeclaration' || stmt.kind !== 'const') continue;
      for (const d of stmt.declarations) {
        if (d.id?.type !== 'Identifier' || !d.init) continue;
        const read = firstRead(d.init, bodyScope);
        if (!read) continue;
        const b = bodyScope?.resolve(d.id.name);
        // Every reference to the const: inside a text hole or host prop, nowhere else.
        const refs: any[] = [];
        walk(program, scopeOf, (n, parent, key, scope) => {
          if (
            n.type === 'Identifier' &&
            n !== d.id &&
            n.name === d.id.name &&
            isReference(n, parent, key) &&
            scope.resolve(n.name) === b
          )
            refs.push(n);
        });
        if (!refs.length) continue;
        const bindable = refs.every((r) =>
          containers.some(
            (c) =>
              (c.where === 'text' || c.where === 'prop') &&
              r.start >= c.node.start &&
              r.end <= c.node.end &&
              !inStoredFunction(c.node.expression, r),
          ),
        );
        if (!bindable) continue;
        const first = containers.find((c) => refs[0].start >= c.node.start && refs[0].end <= c.node.end)!;
        const bindAs = (h: string): string => (first.where === 'text' ? `{${h}}` : `${first.attr}={${h}}`);
        nativeReport(
          RULE6,
          d,
          `\`${d.id.name}\` holds \`${short(read, 32)}\`, read during render, and is only shown in markup.`,
          READ_WHY,
          deriveFix(read, bodyScope, d.init, bindAs) + ` (then drop \`${d.id.name}\`)`,
        );
      }
    }
  }

  // Escape hatch.
  const lines = code.split(/\r?\n/);
  for (const f of findings) {
    const a = allowOn(lines, f.line, f.rule);
    if (a) {
      f.allowed = true;
      f.reason = a.reason;
    }
  }
  return findings.sort((a, b) => a.line - b.line || a.column - b.column);
}

/** Whether `target` sits inside a function stored by `expr` (not one handed to a call, which runs now). */
function inStoredFunction(expr: any, target: any): boolean {
  let hit = false;
  const visit = (n: any, parent: any, key: string | null): void => {
    if (hit || !n || typeof n !== 'object' || target.start < n.start || target.end > n.end) return;
    if (FUNCTION_TYPES.has(n.type) && !(parent?.type === 'CallExpression' && key === 'arguments')) {
      hit = true;
      return;
    }
    children(n, (c, k) => visit(c, n, k));
  };
  visit(expr, null, null);
  return hit;
}

/** Same reference test as the compiler (isIdentifierReference), for expressions. */
function isReference(node: any, parent: any, key: string | null): boolean {
  if (!parent) return true;
  if (
    (parent.type === 'MemberExpression' || parent.type === 'JSXMemberExpression') &&
    key === 'property' &&
    !parent.computed
  )
    return false;
  if (
    (parent.type === 'Property' || parent.type === 'PropertyDefinition' || parent.type === 'MethodDefinition') &&
    key === 'key' &&
    !parent.computed
  )
    return false;
  if (parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement')
    return false;
  if (parent.type === 'ImportSpecifier' || parent.type === 'ExportSpecifier') return false;
  return true;
}

function allowOn(lines: string[], line: number, rule: string): { reason: string | null } | null {
  const match = (s: string | undefined): { reason: string | null } | null => {
    const m = /bake-allow\s+([\w-]+(?:[\s,]+[\w-]+)*?)(?:\s*(?:--|:)\s*(.*?))?\s*(?:\*\/\}?|$)/.exec(s ?? '');
    if (!m) return null;
    return m[1].split(/[\s,]+/).includes(rule) ? { reason: m[2]?.trim() || null } : null;
  };
  const same = match(lines[line - 1]);
  if (same) return same;
  const above = lines[line - 2];
  return /^\s*(\/\/|\/\*|\{\/\*)\s*bake-allow\b/.test(above ?? '') ? match(above) : null;
}

// ---------------------------------------------------------------- project

function tsrxFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) tsrxFiles(p, out);
    else if (name.endsWith('.tsrx')) out.push(p);
  }
  return out;
}

/**
 * Checks every .tsrx under <root>/src. Returns `{ files, findings, allowed, strict }` (paths
 * relative to root, `/`). With `strict`, findings are errors (`severity: 'error'`); sites allowed by
 * `bake-allow` stay allowed.
 */
export function checkProject(
  root: string,
  { dirs = ['src'], strict = false, off = null }: { dirs?: string[]; strict?: boolean; off?: string | null } = {},
): AotProjectResult {
  const files = dirs.flatMap((d) => tsrxFiles(join(root, d)));
  const all: AotFinding[] = [];
  for (const f of files) {
    const rel = relative(root, f).split(sep).join('/');
    all.push(...checkSource(readFileSync(f, 'utf8'), rel));
  }
  if (strict) for (const f of all) if (!f.allowed) f.severity = 'error';
  return {
    files: files.length,
    findings: all.filter((f) => !f.allowed),
    allowed: all.filter((f) => f.allowed),
    strict,
    off: strict ? null : off,
  };
}

/** `"bakenative": { "strictAot": true | false }` in the app's package.json; undefined when unset (or
 *  not a boolean: only an explicit `false` turns strict off). */
export function strictAotConfig(root: string): boolean | undefined {
  try {
    const v = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))?.bakenative?.strictAot;
    return typeof v === 'boolean' ? v : undefined;
  } catch {
    return undefined;
  }
}

export const STRICT_OFF_CLI = '--no-strict-aot';
export const STRICT_OFF_PKG = '"bakenative": { "strictAot": false } in package.json';

/**
 * Strict AOT is the default (fail closed). Only an explicit opt-out turns it off: `--no-strict-aot`
 * (cli === false) or `"bakenative": { "strictAot": false }`. The CLI wins over package.json.
 * Returns `{ strict, off }`; `off` names the switch that turned it off.
 */
export function resolveStrictAot(root: string, cli?: boolean): { strict: boolean; off: string | null } {
  if (cli === true) return { strict: true, off: null };
  if (cli === false) return { strict: false, off: STRICT_OFF_CLI };
  if (strictAotConfig(root) === false) return { strict: false, off: STRICT_OFF_PKG };
  return { strict: true, off: null };
}

// ---------------------------------------------------------------- output (react-doctor style)

const allowComment = (rule: string): string => `// bake-allow ${rule} -- <reason>`;
/** How to get past strict AOT: one site, or the whole app. */
export const strictOptOut = (): string =>
  `to allow one site: // bake-allow <rule> -- <reason> ({/* … */} inside markup); to turn strict AOT off for the app: ${STRICT_OFF_CLI} or ${STRICT_OFF_PKG}`;
/** The last line of a non-strict report. */
export const strictOffLine = (off?: string | null): string =>
  `strict AOT is off (${off ?? 'not strict'}); AOT fast-path findings do not fail the build`;

/** Human output: one block per finding with the source line, then a per-rule summary. */
export function formatReport(
  result: AotProjectResult,
  root: string,
  { color = false }: { color?: boolean } = {},
): string {
  const c = (code: string, s: string): string => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  const out: string[] = [];
  const texts = new Map<string, string[]>();
  const lineOf = (file: string, line: number): string => {
    if (!texts.has(file)) {
      let t: string[] = [];
      try {
        t = readFileSync(join(root, file), 'utf8').split(/\r?\n/);
      } catch {}
      texts.set(file, t);
    }
    return texts.get(file)![line - 1] ?? '';
  };
  const strict = result.strict === true;
  const mark = strict ? c('31', '✗') : c('33', '⚠');
  for (const f of result.findings) {
    out.push(
      `${mark} ${c('1', `${f.file}:${f.line}:${f.column}`)}  ${c('36', f.rule)} ${c('2', `(rule ${RULES[f.rule]?.rule ?? '?'})`)}`,
    );
    out.push(`  ${f.message}`);
    const text = lineOf(f.file, f.line);
    if (text) {
      const gutter = String(f.line).padStart(4);
      const width =
        f.endLine === f.line ? Math.max(1, f.endColumn - f.column) : Math.max(1, text.length - f.column + 1);
      out.push(c('2', `  ${gutter} | `) + text);
      out.push(
        c('2', `  ${' '.repeat(gutter.length)} | `) +
          ' '.repeat(f.column - 1) +
          c('33', '^'.repeat(Math.min(width, 80))),
      );
    }
    out.push(`  ${c('2', 'why:')} ${f.why}`);
    out.push(`  ${c('32', 'fix:')} ${f.fix}`);
    if (strict) out.push(`  ${c('2', 'allow:')} ${allowComment(f.rule)} on this line or alone on the line above`);
    out.push('');
  }
  const byRule: [string, number][] = Object.keys(RULES).map((r) => [
    r,
    result.findings.filter((f) => f.rule === r).length,
  ]);
  const n = result.findings.length;
  const filesWith = new Set(result.findings.map((f) => f.file)).size;
  out.push(
    n === 0
      ? `${c('32', '✓')} AOT fast path: no findings in ${result.files} .tsrx ${result.files === 1 ? 'file' : 'files'}`
      : strict
        ? `${mark} AOT fast path: ${n} ${n === 1 ? 'error' : 'errors'} in ${filesWith} of ${result.files} .tsrx files (${byRule
            .filter(([, k]) => k)
            .map(([r, k]) => `${r} ${k}`)
            .join(', ')}); the build fails (strict AOT is the default)\n  ${strictOptOut()}`
        : `${mark} AOT fast path: ${n} ${n === 1 ? 'warning' : 'warnings'} in ${filesWith} of ${result.files} .tsrx files (${byRule
            .filter(([, k]) => k)
            .map(([r, k]) => `${r} ${k}`)
            .join(', ')}); the build continues`,
  );
  if (result.allowed.length) {
    out.push(
      `  ${result.allowed.length} allowed by bake-allow: ${result.allowed.map((f) => `${f.file}:${f.line} ${f.rule}${f.reason ? ` (${f.reason})` : ' (no reason given)'}`).join('; ')}`,
    );
  }
  if (!strict) out.push(c('33', strictOffLine(result.off)));
  return out.join('\n');
}

/** Machine-readable form (bake build --json `aot`, bake aot --json). */
export function jsonReport(result: AotProjectResult) {
  const strip = ({ allowed, ...f }: AotFinding) => f;
  const n = result.findings.length;
  return {
    strict: result.strict === true,
    off: result.strict ? null : (result.off ?? null),
    optOut: result.strict ? strictOptOut() : strictOffLine(result.off),
    files: result.files,
    warnings: result.strict ? 0 : n,
    errors: result.strict ? n : 0,
    findings: result.findings.map(strip),
    allowed: result.allowed.map(strip),
    rules: Object.fromEntries(
      Object.entries(RULES).map(([id, r]) => [
        id,
        { ...r, count: result.findings.filter((f) => f.rule === id).length },
      ]),
    ),
  };
}
