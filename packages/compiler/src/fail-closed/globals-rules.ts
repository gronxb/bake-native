// Specific global API rules: getComputedStyle, crypto, visualViewport, document events, and dialogs.
import { issue } from '@bake-native/core/host';
import { lit, literalPrefix, VISITOR_KEYS, walkAst } from './ast-utils.ts';
import { deadBranches } from './dead-branches.ts';
import { freeReferences, staticPropName, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

/** Collects identifier names bound by a destructuring/identifier pattern. */
function collectPatternNames(pattern: any, out: string[]): void {
  if (!pattern || typeof pattern.type !== 'string') return;
  if (pattern.type === 'Identifier') {
    out.push(pattern.name);
  } else if (pattern.type === 'RestElement') {
    collectPatternNames(pattern.argument, out);
  } else if (pattern.type === 'AssignmentPattern') {
    collectPatternNames(pattern.left, out);
  } else if (pattern.type === 'ArrayPattern') {
    for (const el of pattern.elements ?? []) collectPatternNames(el, out);
  } else if (pattern.type === 'ObjectPattern') {
    for (const prop of pattern.properties ?? []) {
      collectPatternNames(prop.type === 'RestElement' ? prop.argument : prop.value, out);
    }
  }
}

/** The reads of `getComputedStyle(el)` the build can see: `.<property>` (directly, computed literal,
 *  destructured, or through a `const` it was stored in) and `getPropertyValue('<literal>')` (the
 *  camelCase name, or a custom property `--name` as written, also when only its `--` start is
 *  literal), plus calls on the page's `<html>` / `<body>` and unsupported pseudoElement arguments. */
function computedStyleReads(
  program: any,
  dead: Set<any>,
  refs?: FreeReference[],
): {
  reads: { name: string; node: any }[];
  page: { which: string; node: any }[];
  pseudo: { value: string; node: any }[];
} {
  const isFree = new Set(
    (refs ?? freeReferences(program)).filter((r) => r.name === 'getComputedStyle' && !r.member).map((r) => r.node),
  );
  if (!isFree.size) return { reads: [], page: [], pseudo: [] };
  const isCall = (n: any): boolean =>
    n?.type === 'CallExpression' && n.callee.type === 'Identifier' && isFree.has(n.callee);
  const scopes: { map: Map<string, boolean>; hoistTarget: boolean }[] = [{ map: new Map(), hoistTarget: true }];
  const currentHoistMap = (): Map<string, boolean> => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i]!.hoistTarget) return scopes[i]!.map;
    }
    return scopes[0]!.map;
  };
  const isStoredStyle = (name: string): boolean => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      const hit = scopes[i]!.map.get(name);
      if (hit !== undefined) return hit;
    }
    return false;
  };
  const isStyle = (n: any): boolean => isCall(n) || (n?.type === 'Identifier' && isStoredStyle(n.name));
  const camel = (name: string): string => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const pageElement = (n: any): string | null =>
    n?.type === 'MemberExpression' &&
    !n.computed &&
    n.object.type === 'Identifier' &&
    n.object.name === 'globalThis' &&
    (n.property.name === '__bakePageHtml' || n.property.name === '__bakePageBody')
      ? n.property.name
      : null;
  const reads: { name: string; node: any }[] = [];
  const page: { which: string; node: any }[] = [];
  const collectVarNames = (node: any, out: string[]): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      return;
    }
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      for (const d of node.declarations ?? []) collectPatternNames(d.id, out);
    }
    const keys = VISITOR_KEYS[node.type] ?? Object.keys(node);
    for (const key of keys) {
      const v = node[key];
      if (Array.isArray(v)) for (let j = 0; j < v.length; j++) collectVarNames(v[j], out);
      else if (v && typeof v.type === 'string') collectVarNames(v, out);
    }
  };
  const bindStmtList = (stmts: any[], scope: Map<string, boolean>): void => {
    const hoistMap = currentHoistMap();
    for (const rawStmt of stmts) {
      if (!rawStmt || typeof rawStmt.type !== 'string' || dead.has(rawStmt)) continue;
      const stmt = rawStmt.type === 'ExportNamedDeclaration' && rawStmt.declaration ? rawStmt.declaration : rawStmt;
      if (stmt.type === 'FunctionDeclaration' && stmt.id?.type === 'Identifier') {
        scope.set(stmt.id.name, false);
      } else if (stmt.type === 'ClassDeclaration' && stmt.id?.type === 'Identifier') {
        scope.set(stmt.id.name, false);
      } else if (stmt.type === 'ImportDeclaration') {
        for (const spec of stmt.specifiers ?? []) {
          if (spec.local?.type === 'Identifier') scope.set(spec.local.name, false);
        }
      } else if (stmt.type === 'VariableDeclaration') {
        const target = stmt.kind === 'var' ? hoistMap : scope;
        for (const d of stmt.declarations ?? []) {
          if (stmt.kind === 'const' && d.id?.type === 'Identifier' && isCall(d.init)) {
            target.set(d.id.name, true);
          } else {
            const names: string[] = [];
            collectPatternNames(d.id, names);
            for (const name of names) target.set(name, false);
          }
        }
      }
    }
  };
  const pseudo: { value: string; node: any }[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (isCall(node)) {
      if (pageElement(node.arguments[0]))
        page.push({ which: pageElement(node.arguments[0])!, node: node.arguments[0] });
      const pseudoArg = node.arguments[1];
      if (pseudoArg) {
        const pv = lit(pseudoArg);
        const isNullish =
          pv === null ||
          pv === '' ||
          (pseudoArg.type === 'Identifier' && pseudoArg.name === 'undefined') ||
          (pseudoArg.type === 'UnaryExpression' && pseudoArg.operator === 'void');
        if (!isNullish) {
          pseudo.push({ value: typeof pv === 'string' ? pv : 'pseudo-element', node: pseudoArg });
        }
      }
    }
    if (node.type === 'MemberExpression' && isStyle(node.object)) {
      const prop = staticPropName(node.property, node.computed);
      if (prop && prop !== 'getPropertyValue') reads.push({ name: prop, node: node.property });
    }
    if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && isStyle(node.init)) {
      for (const p of node.id.properties) {
        if (p.type !== 'Property') continue;
        const prop = staticPropName(p.key, p.computed);
        if (prop && prop !== 'getPropertyValue') reads.push({ name: prop, node: p.key });
      }
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'MemberExpression' &&
      !node.callee.computed &&
      node.callee.property.name === 'getPropertyValue' &&
      isStyle(node.callee.object)
    ) {
      const arg = node.arguments[0];
      if (arg?.type === 'Literal' && typeof arg.value === 'string') {
        reads.push({ name: arg.value.startsWith('--') ? arg.value : camel(arg.value), node: arg });
      } else if (literalPrefix(arg).startsWith('--')) {
        reads.push({ name: literalPrefix(arg), node: arg });
      }
    }
    let pushed = false;
    if (node.type === 'Program') {
      const hoisted: string[] = [];
      for (const s of node.body ?? []) collectVarNames(s, hoisted);
      for (const name of hoisted) scopes[0]!.map.set(name, false);
      bindStmtList(node.body ?? [], scopes[0]!.map);
    } else if (node.type === 'BlockStatement') {
      const scope = new Map<string, boolean>();
      bindStmtList(node.body ?? [], scope);
      scopes.push({ map: scope, hoistTarget: false });
      pushed = true;
    } else if (node.type === 'SwitchStatement') {
      const scope = new Map<string, boolean>();
      for (const c of node.cases ?? []) bindStmtList(c.consequent ?? [], scope);
      scopes.push({ map: scope, hoistTarget: false });
      pushed = true;
    } else if (
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression'
    ) {
      const scope = new Map<string, boolean>();
      if (node.id?.type === 'Identifier') scope.set(node.id.name, false);
      const paramNames: string[] = [];
      for (const p of node.params ?? []) collectPatternNames(p, paramNames);
      for (const name of paramNames) scope.set(name, false);
      const hoisted: string[] = [];
      collectVarNames(node.body, hoisted);
      for (const name of hoisted) scope.set(name, false);
      scopes.push({ map: scope, hoistTarget: true });
      pushed = true;
    } else if (node.type === 'CatchClause') {
      const scope = new Map<string, boolean>();
      const names: string[] = [];
      collectPatternNames(node.param, names);
      for (const name of names) scope.set(name, false);
      scopes.push({ map: scope, hoistTarget: false });
      pushed = true;
    } else if (node.type === 'ForStatement' || node.type === 'ForInStatement' || node.type === 'ForOfStatement') {
      const init = node.type === 'ForStatement' ? node.init : node.left;
      if (init?.type === 'VariableDeclaration') {
        const scope = new Map<string, boolean>();
        bindStmtList([init], scope);
        scopes.push({ map: scope, hoistTarget: false });
        pushed = true;
      }
    }
    const keys = VISITOR_KEYS[node.type] ?? Object.keys(node);
    for (const key of keys) {
      const v = node[key];
      if (Array.isArray(v)) for (let j = 0; j < v.length; j++) walk(v[j]);
      else if (v && typeof v.type === 'string') walk(v);
    }
    if (pushed) scopes.pop();
  };
  walk(program);
  return { reads, page, pseudo };
}

/** `getComputedStyle(el)` reads outside the properties native elements answer. */
export function computedStyleIssues(program: any, dead: Set<any>, refs?: FreeReference[]): any[] {
  const supported = new Set<string>(SUPPORT.element.computedStyle);
  const { reads, page, pseudo } = computedStyleReads(program, dead, refs);
  const out: any[] = [];
  for (const { name, node } of reads) {
    if (name.startsWith('--') || supported.has(name)) continue;
    out.push({
      ...issue(
        'element-computed-style',
        name,
        `getComputedStyle(...).${name}`,
        null,
        `native elements answer only ${[...supported].join(', ')} and custom properties (getPropertyValue('--name'))`,
        'one of those properties, or branch on import.meta.env.BAKE_TARGET',
      ),
      start: node.start,
    });
  }
  for (const { which, node } of page) {
    const name = which === '__bakePageHtml' ? 'document.documentElement' : 'document.body';
    out.push({
      ...issue(
        'element-computed-style',
        name,
        `getComputedStyle(${name})`,
        null,
        'native targets compute styles only for elements the app renders',
        "an element from a ref: custom properties set on :root inherit to it, so getComputedStyle(ref.current).getPropertyValue('--name') reads them",
      ),
      start: node.start,
    });
  }
  for (const { value, node } of pseudo) {
    out.push({
      ...issue(
        'element-computed-style-pseudo',
        value,
        `getComputedStyle(el, ${JSON.stringify(value)})`,
        null,
        'native getComputedStyle does not compute pseudo-element styles (the second argument is ignored)',
        'read styles from an element ref without a pseudo-element argument, or branch on import.meta.env.BAKE_TARGET',
      ),
      start: node.start,
    });
  }
  return out;
}

/** The bundle reads a custom property (`getPropertyValue('--name')`): the runtime must answer
 *  them (requires.globals `custom-properties`). */
export function usesCustomProperties(program: any): boolean {
  return computedStyleReads(program, new Set()).reads.some((r) => r.name.startsWith('--'));
}

/** `crypto.<member>` outside what web-crypto.js installs (`crypto.subtle`, ...): a build error.
 *  `typeof crypto.subtle` (a feature test) is allowed and reads undefined. */
export function cryptoIssues(program: any, isDead: (pos: number) => boolean): any[] {
  const members = SUPPORT.globals.crypto;
  const free = new Set(
    freeReferences(program)
      .filter((r) => r.name === 'crypto' && !r.member)
      .map((r) => r.node),
  );
  const isCrypto = (n: any): boolean =>
    (n?.type === 'Identifier' && free.has(n)) ||
    (n?.type === 'MemberExpression' &&
      !n.computed &&
      n.object.type === 'Identifier' &&
      n.object.name === 'globalThis' &&
      n.property.name === 'crypto');
  const out: any[] = [];
  walkAst(program, (n, parent) => {
    if (
      n.type !== 'MemberExpression' ||
      n.computed ||
      !isCrypto(n.object) ||
      members.includes(n.property.name) ||
      isDead(n.start)
    )
      return;
    if (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') return;
    const name = n.property.name;
    const e = SUPPORT.globals.unsupported[`crypto.${name}`];
    out.push({
      ...issue(
        e ? `global-crypto-${name}` : 'global-crypto',
        `crypto.${name}`,
        `crypto.${name}`,
        e,
        `native targets have only crypto.${members.join(' and crypto.')}`,
        'branch on import.meta.env.BAKE_TARGET',
      ),
      start: n.property.start,
    });
  });
  return out;
}

/** `visualViewport.addEventListener('<type>', ...)` for a type other than resize or scroll:
 *  visualViewport dispatches only those two (visual-viewport-event). */
export function visualViewportEventIssues(
  program: any,
  isDead: (pos: number) => boolean,
  refs?: FreeReference[],
): any[] {
  const free = new Set(
    (refs ?? freeReferences(program)).filter((r) => r.name === 'visualViewport' && !r.member).map((r) => r.node),
  );
  if (!free.size) return [];
  const isVisualViewport = (o: any): boolean =>
    (o?.type === 'Identifier' && free.has(o)) ||
    (o?.type === 'MemberExpression' &&
      !o.computed &&
      o.property.name === 'visualViewport' &&
      o.object.type === 'Identifier' &&
      o.object.name === 'globalThis');
  const out: any[] = [];
  walkAst(program, (n) => {
    if (n.type !== 'CallExpression' || isDead(n.start)) return;
    const c = n.callee;
    if (
      c.type !== 'MemberExpression' ||
      c.computed ||
      !['addEventListener', 'removeEventListener'].includes(c.property.name)
    )
      return;
    const type = lit(n.arguments[0]);
    if (!isVisualViewport(c.object) || typeof type !== 'string' || type === 'resize' || type === 'scroll') return;
    out.push({
      ...issue(
        'visual-viewport-event',
        `visualViewport:${type}`,
        `visualViewport.${c.property.name}('${type}')`,
        null,
        "visualViewport dispatches only 'resize' and 'scroll'",
        "listen for 'resize' or 'scroll', or branch on import.meta.env.BAKE_TARGET",
      ),
      start: n.arguments[0].start,
    });
  });
  return out;
}

/** Whether a bundle names document.visibilityState, document.hidden or document's
 *  add/removeEventListener (`bake build` rewrites them to globalThis.__bakeDocument). */
export function usesVisibility(program: any): boolean {
  return freeReferences(program).some((r) => r.name === '__bakeDocument');
}

/** `document.addEventListener('<type>', ...)` for a type other than visibilitychange and
 *  pointerdown: the native document dispatches only those (document-event). */
export function documentEventIssues(program: any, isDead: (pos: number) => boolean): any[] {
  const out: any[] = [];
  walkAst(program, (n) => {
    if (n.type !== 'CallExpression' || isDead(n.start)) return;
    const c = n.callee;
    if (
      c.type !== 'MemberExpression' ||
      c.computed ||
      !['addEventListener', 'removeEventListener'].includes(c.property.name)
    )
      return;
    const o = c.object;
    const isDocument =
      o.type === 'MemberExpression' &&
      !o.computed &&
      o.property.name === '__bakeDocument' &&
      o.object.type === 'Identifier' &&
      o.object.name === 'globalThis';
    const type = lit(n.arguments[0]);
    if (!isDocument || typeof type !== 'string' || type === 'visibilitychange' || type === 'pointerdown') return;
    out.push({
      ...issue(
        'document-event',
        `document:${type}`,
        `document.${c.property.name}('${type}')`,
        null,
        "the native document dispatches only 'visibilitychange' and 'pointerdown'",
        'listen on an element handle from a ref, or branch on import.meta.env.BAKE_TARGET',
      ),
      start: n.arguments[0].start,
    });
  });
  return out;
}

/** Calls of the global `name` (`name(...)`, `globalThis.name(...)`) with their ancestors, innermost
 *  first, outside dead branches. */
function globalCalls(
  program: any,
  name: string,
  isDead: (pos: number) => boolean,
  refs?: FreeReference[],
): { node: any; ancestors: any[] }[] {
  const callees = new Set((refs ?? freeReferences(program)).filter((r) => r.name === name).map((r) => r.node));
  if (!callees.size) return [];
  const out: { node: any; ancestors: any[] }[] = [];
  const stack: any[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'CallExpression' && !isDead(node.start)) {
      const c = node.callee;
      if (
        (c.type === 'Identifier' && callees.has(c)) ||
        (c.type === 'MemberExpression' && !c.computed && callees.has(c.property))
      ) {
        out.push({ node, ancestors: stack.slice().reverse() });
      }
    }
    stack.push(node);
    const keys = VISITOR_KEYS[node.type];
    if (keys !== undefined) {
      for (let i = 0; i < keys.length; i++) {
        const v = node[keys[i]];
        if (!v) continue;
        if (Array.isArray(v)) for (let j = 0; j < v.length; j++) walk(v[j]);
        else if (typeof v.type === 'string') walk(v);
      }
    } else {
      for (const k in node) {
        if (k === 'type' || k === 'start' || k === 'end' || k === 'loc' || k === 'range') continue;
        const v = node[k];
        if (Array.isArray(v)) for (let j = 0; j < v.length; j++) walk(v[j]);
        else if (v && typeof v.type === 'string') walk(v);
      }
    }
    stack.pop();
  };
  walk(program);
  return out;
}

/** The parent of a call, past parentheses and optional chains: [parent, the child it holds]. */
function callParent(node: any, ancestors: any[]): [any, any] {
  let child = node;
  let i = 0;
  while (ancestors[i]?.type === 'ParenthesizedExpression' || ancestors[i]?.type === 'ChainExpression')
    child = ancestors[i++];
  return [ancestors[i], child];
}

/** Native dialogs return a Promise (dialogs.js), the web's return the result itself. */
export function dialogIssues(program: any, isDead: (pos: number) => boolean, refs?: FreeReference[]): any[] {
  const out: any[] = [];
  const isPromiseResolve = (n: any): boolean =>
    n?.type === 'CallExpression' &&
    n.callee.type === 'MemberExpression' &&
    !n.callee.computed &&
    n.callee.object.type === 'Identifier' &&
    n.callee.object.name === 'Promise' &&
    n.callee.property.name === 'resolve';
  for (const name of ['alert', 'confirm', 'prompt']) {
    for (const { node, ancestors } of globalCalls(program, name, isDead, refs)) {
      const [p, child] = callParent(node, ancestors);
      if (
        p?.type === 'MemberExpression' &&
        p.object === child &&
        !p.computed &&
        ['then', 'catch', 'finally'].includes(p.property.name)
      ) {
        const webReturn = name === 'alert' ? 'undefined' : name === 'confirm' ? 'a boolean' : 'a string or null';
        out.push({
          id: 'global-dialog-then',
          subject: name,
          start: node.start,
          message:
            `${name}(x).${p.property.name}(...) throws on the web, where ${name}() returns ${webReturn}, not a Promise (on native it returns a Promise). ` +
            `Instead: \`await ${name}(x)\` in an async function, or \`Promise.resolve(${name}(x)).${p.property.name}(...)\` (global-dialog-then).`,
        });
        continue;
      }
      if (name !== 'confirm' && name !== 'prompt') continue;
      const ok =
        p?.type === 'AwaitExpression' ||
        p?.type === 'ReturnStatement' ||
        (p?.type === 'ArrowFunctionExpression' && p.body === child) ||
        (isPromiseResolve(p) && p.arguments[0] === child);
      if (ok) continue;
      out.push({
        id: 'global-confirm-sync',
        subject: name,
        start: node.start,
        message:
          name === 'confirm'
            ? 'confirm() returns a Promise<boolean> on native targets: the system dialog cannot block the UI thread, so its result is not a boolean here ' +
              '(`if (confirm(x))` is always true). Instead: `if (await confirm(x))` in an async function; await also works on the web, where confirm() returns the boolean (global-confirm-sync).'
            : 'prompt() returns a Promise<string | null> on native targets: the system dialog cannot block the UI thread, so its result is not a string or null here ' +
              '(`const v = prompt(x)` is a Promise). Instead: `await prompt(x)` in an async function; await also works on the web, where prompt() returns the string or null (global-confirm-sync).',
      });
    }
  }
  return out;
}

/** Statements that end a block without running more code. */
const ENDS_BLOCK = new Set(['EmptyStatement', 'BreakStatement', 'ContinueStatement']);

/**
 * Warnings (not errors) for `alert(x);` followed by more code in the same block: on native the
 * dialog does not block, so the code after it runs while it is shown. [{ id, message, start }].
 */
export function dialogWarnings(program: any, refs?: FreeReference[]): { id: string; start: number; message: string }[] {
  const dead = deadBranches(program);
  const deadRanges: [number, number][] = dead.size ? [...dead].map((d) => [d.start, d.end]) : [];
  const isDead = (pos: number): boolean => deadRanges.length > 0 && deadRanges.some(([a, b]) => pos >= a && pos < b);
  const out: { id: string; start: number; message: string }[] = [];
  for (const { node, ancestors } of globalCalls(program, 'alert', isDead, refs)) {
    const statement = ancestors[0];
    const block = ancestors[1];
    if (statement?.type !== 'ExpressionStatement') continue;
    const list = block?.type === 'SwitchCase' ? block.consequent : block?.body;
    if (!Array.isArray(list)) continue;
    const after = list
      .slice(list.indexOf(statement) + 1)
      .filter(
        (s: any) =>
          !ENDS_BLOCK.has(s.type) && !(s.type === 'ReturnStatement' && !s.argument) && s.type !== 'FunctionDeclaration',
      );
    if (!after.length) continue;
    out.push({
      id: 'global-alert-unawaited',
      start: node.start,
      message:
        'alert() does not block on native targets: the system dialog is shown and the code after it runs at once. ' +
        'Write `await alert(x)` to continue after the dialog closes (it also works on the web) (global-alert-unawaited).',
    });
  }
  return out;
}
