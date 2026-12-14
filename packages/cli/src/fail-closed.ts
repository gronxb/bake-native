// Fail closed: native-target checks on the final bundle of `bake build`.
//
// Everything a native target does not support is a build error, never a silent no-op:
//   markup   host plans the bundle still uses: tags, attribute names and values, event handlers
//   globals  free identifiers (and `globalThis.X` reads) the native runtime does not define
//   styles   literal inline `style` values, handed to bake-css-lint like stylesheet rules
// The allow list is native-support.json (shared with the Rust engine: bake_document::native_support).
//
// The bundle is checked after tree-shaking, so code in a branch on import.meta.env.BAKE_TARGET
// that is dead for this target is not checked (the escape hatch for web-only code). Positions
// map back to the sources through the bundle's source map. `// bake-allow <id>` (or
// `/* bake-allow <id> */` in CSS) on the reported line, or alone on the line above, allows one
// finding; the build prints nothing for it.
import { checkElement, imageFit, imageSource, isSafeAreaEdge, issue, safeAreaEdgesGuide } from '@bake-native/core/host';
export { checkElement };

import { readCoreJson } from './package-root.ts';

export const SUPPORT: any = readCoreJson('src/native-support.json');

// ---------------------------------------------------------------- shared diagnostics

// ---------------------------------------------------------------- system modules

/** The framework units of the system modules (keyed by their old subpath, @bake-native/octane/clipboard, ...) in native-support.json. */
export const SYSTEM_MODULES: Record<string, any> = Object.fromEntries(
  Object.entries(SUPPORT.modules ?? {}).filter(([k]) => !k.startsWith('$')),
);

/** The finding for a native bundle that keeps system module `spec` on `target`, or null when that target's host implements it. */
export function moduleIssue(spec: string, target: string): any {
  const entry = SYSTEM_MODULES[spec];
  if (!entry || entry.targets.includes(target)) return null;
  return issue(entry.id, spec, `\`${spec}\` on ${target}`, entry);
}

/** The 1-based line of the import of `spec` in a source text (1 when not found). */
export function importLine(text: string | null | undefined, spec: string): number {
  const at = (text ?? '').search(new RegExp(`(['"])${spec.replace(/[/\\-]/g, '\\$&')}\\1`));
  return at < 0 ? 1 : text!.slice(0, at).split('\n').length;
}

/** Built-in elements a native view renders (`<video>`: the Video player, native-support.json
 *  views.<Name>.element): rendering one links the view (requires.views), as `<bake-name>` does. */
export const VIEW_ELEMENTS: Set<string> = new Set(
  Object.values(SUPPORT.views ?? {})
    .map((v: any) => v?.element)
    .filter((e: any): e is string => typeof e === 'string'),
).add('canvas');

// ---------------------------------------------------------------- markup (same logic as bake_document::native_support::check_element)

/** CSS properties in `css` (a rule or a style value) that inline SVG does not draw, on
 *  an SVG element `tag` (same message as bake_document::native_support::check_svg). */
export function svgCssIssues(css: string, tag: string): any[] {
  const out: any[] = [];
  const body = css.includes('{') ? css.slice(css.indexOf('{') + 1, css.lastIndexOf('}')) : css;
  for (const decl of body.split(';')) {
    const name = decl.split(':')[0]?.trim().toLowerCase();
    // No-effect values (a reset's `transition: none`) lose nothing (bake_svg::no_op).
    const value = decl
      .slice(decl.indexOf(':') + 1)
      .replace(/!important/i, '')
      .trim()
      .toLowerCase();
    if (['none', 'normal', 'auto', 'initial', 'unset', 'inherit', 'revert', 'revert-layer'].includes(value)) continue;
    if (name && SUPPORT.svg.unsupportedCss.includes(name) && !out.some((i) => i.subject === name)) {
      out.push(
        issue(
          'svg-css',
          name,
          `the CSS property \`${name}\` on SVG <${tag}>`,
          null,
          'inline SVG does not draw it',
          'SVG attributes and properties the renderer draws (see the support list)',
        ),
      );
    }
  }
  return out;
}

// ---------------------------------------------------------------- source maps

const B64: Record<string, number> = Object.fromEntries(
  [...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'].map((c, i) => [c, i]),
);

export type DecodedSegment = [number, number, number, number];

/** Decoded `mappings`: per generated line, sorted [column, source, line, column] segments. */
export function decodeMappings(map: { mappings: string }): DecodedSegment[][] {
  const lines: DecodedSegment[][] = [];
  let src = 0,
    ol = 0,
    oc = 0;
  for (const text of map.mappings.split(';')) {
    const segs: DecodedSegment[] = [];
    let gc = 0;
    for (const seg of text.split(',')) {
      if (!seg) continue;
      const v: number[] = [];
      let shift = 0,
        value = 0;
      for (const ch of seg) {
        const d = B64[ch];
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else {
          v.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      gc += v[0];
      if (v.length >= 4) {
        src += v[1];
        ol += v[2];
        oc += v[3];
        segs.push([gc, src, ol, oc]);
      }
    }
    lines.push(segs);
  }
  return lines;
}

/** Original {source, line (1-based), column (0-based)} of a generated offset, or null. */
export function originalPosition(
  map: { sources: string[] },
  decoded: DecodedSegment[][],
  lineStarts: number[],
  offset: number,
): { source: string; line: number; column: number } | null {
  let lo = 0,
    hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= offset) lo = mid;
    else hi = mid - 1;
  }
  const col = offset - lineStarts[lo];
  // The last segment at or before the offset on this line, else the closest line above.
  for (let l = lo; l >= 0 && l > lo - 200; l--) {
    const segs = decoded[l] ?? [];
    let best: DecodedSegment | null = null;
    for (const s of segs) if (l < lo || s[0] <= col) best = s;
    if (best) return { source: map.sources[best[1]], line: best[2] + 1, column: best[3] };
  }
  return null;
}

export function lineStartsOf(code: string): number[] {
  const starts = [0];
  for (let i = 0; i < code.length; i++) if (code.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

// ---------------------------------------------------------------- scope analysis

const FUNCTION_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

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
    // `typeof alias`, or `typeof alias?.method` / `typeof alias.method`.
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
    // Binding patterns: only default values and computed keys are expressions.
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
    else visit(p, parent, 'left'); // member expression target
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
            // `const report = globalThis.reportError; if (typeof report === 'function') report(e)`.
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

// ---------------------------------------------------------------- dead template branches

/**
 * Template branches that are dead for this target. A JS branch on import.meta.env.BAKE_TARGET is
 * tree-shaken from the bundle, but a template `@if (WEB) { ... }` compiles to a call,
 * universalIf(cond, () => then, () => else), which stays: its dead function is skipped here when
 * cond is a build-time constant (a literal, or a const of one, or a comparison of those).
 * Returns the set of dead function nodes.
 */
export function deadBranches(program: any): Set<any> {
  const consts = new Map<string, boolean | string>();
  const evaluate = (n: any, depth = 0): any => {
    if (!n || depth > 8) return undefined;
    if (n.type === 'Literal') return n.value;
    if (n.type === 'Identifier') return consts.get(n.name);
    if (n.type === 'UnaryExpression' && n.operator === '!') {
      const v = evaluate(n.argument, depth + 1);
      return v === undefined ? undefined : !v;
    }
    if (n.type === 'BinaryExpression' && /^[!=]==?$/.test(n.operator)) {
      const a = evaluate(n.left, depth + 1),
        b = evaluate(n.right, depth + 1);
      if (a === undefined || b === undefined) return undefined;
      return n.operator.startsWith('=') ? a === b : a !== b;
    }
    if (n.type === 'LogicalExpression') {
      const a = evaluate(n.left, depth + 1),
        b = evaluate(n.right, depth + 1);
      if (n.operator === '&&')
        return a === false || b === false ? false : a === undefined || b === undefined ? undefined : a && b;
      if (n.operator === '||')
        return a === true || b === true ? true : a === undefined || b === undefined ? undefined : a || b;
    }
    return undefined;
  };
  // Bindings never written after their declaration (the bundle turns module consts into `var`),
  // in source order: a const of a const resolves.
  const written = new Set<string>();
  walkAst(program, (n) => {
    if (n.type === 'AssignmentExpression') for (const name of patternNames(n.left)) written.add(name);
    if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') written.add(n.argument.name);
  });
  walkAst(program, (n, parent) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      parent?.type === 'VariableDeclaration' &&
      (parent.kind === 'const' || !written.has(n.id.name))
    ) {
      const v = evaluate(n.init);
      if (typeof v === 'boolean' || typeof v === 'string') consts.set(n.id.name, v);
    }
  });
  const dead = new Set<any>();
  const isFn = (n: any): boolean => n?.type === 'ArrowFunctionExpression' || n?.type === 'FunctionExpression';
  const calleeName = (callee: any): string | null => {
    while (callee && (callee.type === 'ParenthesizedExpression' || callee.type === 'SequenceExpression'))
      callee = callee.type === 'SequenceExpression' ? callee.expressions.at(-1) : callee.expression;
    if (callee?.type === 'Identifier') return callee.name;
    if (callee?.type === 'MemberExpression' && !callee.computed && callee.property?.type === 'Identifier')
      return callee.property.name;
    return null;
  };
  walkAst(program, (n) => {
    if (n.type !== 'CallExpression') return;
    const name = calleeName(n.callee);
    if (!name || !/universalIf/i.test(name)) return;
    const [cond, then, otherwise] = n.arguments;
    const v = evaluate(cond);
    if (typeof v !== 'boolean') return;
    if (!v && isFn(then)) dead.add(then);
    if (v && isFn(otherwise)) dead.add(otherwise);
  });
  return dead;
}

/** Walk live nodes. A visitor can return false to skip this node's descendants. */
function walkLive(
  node: any,
  visit: (node: any, parent: any) => boolean | void,
  dead: Set<any>,
  parent: any = null,
): void {
  if (!node || typeof node.type !== 'string' || dead.has(node)) return;
  if (visit(node, parent) === false) return;
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) walkLive(c, visit, dead, node);
    else if (v && typeof v.type === 'string') walkLive(v, visit, dead, node);
  }
}

/**
 * The component bindings of the bundle: `const Host = defineUniversalComponent(...)` (the module
 * scope of each source module, inside the bundle's IIFE), as [{ name, start }].
 */
export function componentDeclarations(program: any): { name: string; start: number }[] {
  const out: { name: string; start: number }[] = [];
  walkAst(program, (n) => {
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init?.type === 'CallExpression' &&
      n.init.callee.type === 'Identifier' &&
      /defineUniversalComponent/.test(n.init.callee.name)
    )
      out.push({ name: n.id.name, start: n.start });
  });
  return out;
}

/**
 * Reads of `names` in live code (dead template branches skipped; JS branches on BAKE_TARGET are
 * already tree-shaken), as [{ name, start }]. Declarations, property keys and non-computed
 * member properties are not reads. Conservative: any read counts, not only a render.
 */
export function liveReferences(program: any, names: Set<string>): { name: string; start: number }[] {
  const out: { name: string; start: number }[] = [];
  walkLive(
    program,
    (n, parent) => {
      if (n.type !== 'Identifier' || !names.has(n.name)) return;
      if (parent?.type === 'VariableDeclarator' && parent.id === n) return;
      if (parent?.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
      if (parent?.type === 'Property' && parent.key === n && !parent.computed && !parent.shorthand) return;
      if ((parent?.type === 'FunctionDeclaration' || parent?.type === 'FunctionExpression') && parent.id === n) return;
      out.push({ name: n.name, start: n.start });
    },
    deadBranches(program),
  );
  return out;
}

// ---------------------------------------------------------------- globals

// One index drives native global checks, conditional runtime imports and the support list.
const bundleByGlobal = new Map(
  Object.entries<string[]>(SUPPORT.globals.bundles).flatMap(([bundle, names]) =>
    names.map((name) => [name, bundle] as const),
  ),
);
export const runtimeGlobals: string[] = [...SUPPORT.globals.runtime, ...bundleByGlobal.keys()];

export function globalUsage(programs: any[], include?: (ref: FreeReference, chunk: number) => boolean) {
  const bundles = new Set<string>();
  const names = new Set<string>();
  for (const [i, program] of programs.entries()) {
    for (const ref of freeReferences(program)) {
      const bundle = bundleByGlobal.get(ref.name);
      if (!bundle || (include && !include(ref, i))) continue;
      bundles.add(bundle);
      names.add(ref.name);
    }
  }
  return { bundles, names };
}

/** Members of element handles (element-api.js) and the globals it installs. */
export const ELEMENT_API_MEMBERS = new Set([
  'getBoundingClientRect',
  'getClientRects',
  'offsetLeft',
  'offsetTop',
  'offsetWidth',
  'offsetHeight',
  'offsetParent',
  'clientLeft',
  'clientTop',
  'clientWidth',
  'clientHeight',
  'scrollLeft',
  'scrollTop',
  'scrollWidth',
  'scrollHeight',
  'focus',
  'blur',
  'contains',
  'addEventListener',
  'removeEventListener',
]);
const ELEMENT_API_GLOBALS = ['getComputedStyle', '__bakeActiveElement'];

/** The Popover and `<dialog>` APIs' members on element handles (host-runtime.js): in the bundle
 *  only when it names one. */
export const POPOVER_MEMBERS = new Set([
  'showPopover',
  'hidePopover',
  'togglePopover',
  'showModal',
  'close',
  'requestClose',
  'returnValue',
]);

/** Whether a bundle names an element API: a member of element handles (`ref.current.focus()`) or
 *  getComputedStyle / document.activeElement. `bake build` then includes element-api.js. */
/** Whether a bundle calls (or reads) a Popover API member of an element handle. */
export function usesPopover(program: any): boolean {
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      POPOVER_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

/** Enable native View refs when the bundle names one of these methods. */
export const VIEW_REF_MEMBERS = new Set(['setTransform', 'setOpacity']);

export function usesViewRef(program: any): boolean {
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      VIEW_REF_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

export function usesElementApi(program: any): boolean {
  if (freeReferences(program).some((r) => ELEMENT_API_GLOBALS.includes(r.name))) return true;
  let found = false;
  walkAst(program, (n) => {
    if (
      !found &&
      n.type === 'MemberExpression' &&
      !n.computed &&
      n.property.type === 'Identifier' &&
      ELEMENT_API_MEMBERS.has(n.property.name)
    )
      found = true;
  });
  return found;
}

/** Whether a bundle names document.documentElement or document.body (`bake build` rewrites them to
 *  __bakePageHtml / __bakePageBody). `bake build` then includes page-elements.js. */
export function usesPageElements(program: any): boolean {
  return freeReferences(program).some((r) => r.name === '__bakePageHtml' || r.name === '__bakePageBody');
}

/** The text a string expression starts with, when the build can see it: a literal, the first
 *  part of a template literal, or the left end of a `+` chain. */
function literalPrefix(node: any): string {
  if (node?.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node?.type === 'TemplateLiteral') return node.quasis[0]?.value.cooked ?? '';
  if (node?.type === 'BinaryExpression' && node.operator === '+') return literalPrefix(node.left);
  return '';
}

/** The reads of `getComputedStyle(el)` the build can see: `.<property>` (directly, or through a
 *  `const` it was stored in) and `getPropertyValue('<literal>')` (the camelCase name, or a
 *  custom property `--name` as written, also when only its `--` start is literal), plus calls on
 *  the page's `<html>` / `<body>`. */
function computedStyleReads(
  program: any,
  dead: Set<any>,
): { reads: { name: string; node: any }[]; page: { which: string; node: any }[] } {
  const isFree = new Set(
    freeReferences(program)
      .filter((r) => r.name === 'getComputedStyle' && !r.member)
      .map((r) => r.node),
  );
  const isCall = (n: any): boolean =>
    n?.type === 'CallExpression' && n.callee.type === 'Identifier' && isFree.has(n.callee);
  const stored = new Set<string>();
  walkAst(program, (n) => {
    if (n.type === 'VariableDeclaration' && n.kind === 'const') {
      for (const d of n.declarations) if (d.id.type === 'Identifier' && isCall(d.init)) stored.add(d.id.name);
    }
  });
  const isStyle = (n: any): boolean => isCall(n) || (n?.type === 'Identifier' && stored.has(n.name));
  const camel = (name: string): string => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  // document.documentElement / document.body after the build's rewrite (page-elements.js).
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
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (isCall(node) && pageElement(node.arguments[0]))
      page.push({ which: pageElement(node.arguments[0])!, node: node.arguments[0] });
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.property.type === 'Identifier' &&
      isStyle(node.object)
    ) {
      if (node.property.name !== 'getPropertyValue') reads.push({ name: node.property.name, node: node.property });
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
        // '--safe-' + side, `--${name}`: a custom property, its full name known at run time.
        reads.push({ name: literalPrefix(arg), node: arg });
      }
    }
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  };
  walk(program);
  return { reads, page };
}

/** `getComputedStyle(el)` reads outside the properties native elements answer
 *  (element-computed-style; custom properties `--name` are answered), and getComputedStyle of
 *  the page's `<html>` / `<body>`: the build catches what it can see, the handle throws for the
 *  rest. */
function computedStyleIssues(program: any, dead: Set<any>): any[] {
  const supported = new Set<string>(SUPPORT.element.computedStyle);
  const { reads, page } = computedStyleReads(program, dead);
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
  return out;
}

/** The bundle reads a custom property (`getPropertyValue('--name')`): the runtime must answer
 *  them (requires.globals `custom-properties`). */
export function usesCustomProperties(program: any): boolean {
  return computedStyleReads(program, new Set()).reads.some((r) => r.name.startsWith('--'));
}

/** `crypto.<member>` outside what web-crypto.js installs (`crypto.subtle`, ...): a build error.
 *  `typeof crypto.subtle` (a feature test) is allowed and reads undefined. */
function cryptoIssues(program: any, isDead: (pos: number) => boolean): any[] {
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
function visualViewportEventIssues(program: any, isDead: (pos: number) => boolean): any[] {
  const free = new Set(
    freeReferences(program)
      .filter((r) => r.name === 'visualViewport' && !r.member)
      .map((r) => r.node),
  );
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
 *  add/removeEventListener (`bake build` rewrites them to globalThis.__bakeDocument). `bake build`
 *  then includes visibility.js, and the manifest requires the runtime global `visibility`. */
export function usesVisibility(program: any): boolean {
  return freeReferences(program).some((r) => r.name === '__bakeDocument');
}

/** `document.addEventListener('<type>', ...)` for a type other than visibilitychange and
 *  pointerdown: the native document dispatches only those (document-event). */
function documentEventIssues(program: any, isDead: (pos: number) => boolean): any[] {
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
function globalCalls(program: any, name: string, isDead: (pos: number) => boolean): { node: any; ancestors: any[] }[] {
  const callees = new Set(
    freeReferences(program)
      .filter((r) => r.name === name)
      .map((r) => r.node),
  );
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
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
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

/**
 * Native dialogs return a Promise (dialogs.js), the web's return the result itself. The code that
 * is right on both awaits it:
 * - confirm() and prompt() must be awaited, returned or passed to Promise.resolve: `if (confirm(x))`
 *   would always be true and `const v = prompt(x)` would be a Promise on native (global-confirm-sync).
 * - `.then` / `.catch` / `.finally` on alert(), confirm() or prompt() throws on the web, where there
 *   is no Promise (global-dialog-then).
 */
function dialogIssues(program: any, isDead: (pos: number) => boolean): any[] {
  const out: any[] = [];
  const isPromiseResolve = (n: any): boolean =>
    n?.type === 'CallExpression' &&
    n.callee.type === 'MemberExpression' &&
    !n.callee.computed &&
    n.callee.object.type === 'Identifier' &&
    n.callee.object.name === 'Promise' &&
    n.callee.property.name === 'resolve';
  for (const name of ['alert', 'confirm', 'prompt']) {
    for (const { node, ancestors } of globalCalls(program, name, isDead)) {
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
export function dialogWarnings(program: any): { id: string; start: number; message: string }[] {
  const dead = deadBranches(program);
  const deadRanges: [number, number][] = [...dead].map((d) => [d.start, d.end]);
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  const out: { id: string; start: number; message: string }[] = [];
  for (const { node, ancestors } of globalCalls(program, 'alert', isDead)) {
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

export function globalAllowed(name: string): boolean {
  const g = SUPPORT.globals;
  return (
    g.hermes.includes(name) ||
    runtimeGlobals.includes(name) ||
    g.runtimePrefixes.some((p: string) => name.startsWith(p))
  );
}

/** Global findings of a program: [{ id, subject, message, start }]. Intl is the Intl lint's. */
export function globalIssues(program: any, renderer = 'octane'): any[] {
  const g = SUPPORT.globals;
  const out: any[] = [];
  const dead = deadBranches(program);
  const deadRanges: [number, number][] = [...dead].map((d) => [d.start, d.end]);
  const isDead = (pos: number): boolean => deadRanges.some(([a, b]) => pos >= a && pos < b);
  for (const r of freeReferences(program)) {
    if (isDead(r.node.start)) continue;
    if (r.guarded || r.name === 'Intl' || globalAllowed(r.name)) continue;
    const e = g.unsupported[r.name];
    const entry = typeof e?.instead === 'object' ? { ...e, instead: e.instead[renderer] } : e;
    const what = r.member ? `globalThis.${r.name}` : `the global \`${r.name}\``;
    out.push({
      ...issue(
        e ? `global-${r.name}` : 'global-unknown',
        r.name,
        what,
        entry,
        'the native runtime does not define it',
        'guard it with typeof, or branch on import.meta.env.BAKE_TARGET',
      ),
      start: r.node.start,
    });
  }
  out.push(...computedStyleIssues(program, dead));
  out.push(...cryptoIssues(program, isDead));
  out.push(...dialogIssues(program, isDead));
  out.push(...documentEventIssues(program, isDead));
  out.push(...visualViewportEventIssues(program, isDead));
  // console.* beyond what the native bridge installs.
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    if (
      node.type === 'MemberExpression' &&
      !node.computed &&
      node.object.type === 'Identifier' &&
      node.object.name === 'console' &&
      !g.console.includes(node.property.name)
    ) {
      out.push({
        ...issue(
          'global-console',
          `console.${node.property.name}`,
          `console.${node.property.name}`,
          null,
          `the native console has only ${g.console.join(', ')}`,
          'console.log',
        ),
        start: node.property.start,
      });
    }
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
  };
  walk(program);
  return out;
}

// ---------------------------------------------------------------- markup in the bundle

const lit = (n: any): any =>
  n?.type === 'Literal'
    ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length
      ? n.quasis[0].value.cooked
      : undefined;

/** Plain value of a literal AST (objects / arrays of literals), else undefined. */
function value(n: any): any {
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

function walkAst(node: any, visit: (node: any, parent: any) => void, parent: any = null): void {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const k in node) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    const v = node[k];
    if (Array.isArray(v)) for (const c of v) walkAst(c, visit, node);
    else if (v && typeof v.type === 'string') walkAst(v, visit, node);
  }
}

/**
 * The root component's props as its first parameter declares them: the `App` function whose
 * position `inRoot(start)` says is in src/App.tsrx. `{ keys: [{ name, hasDefault, start }],
 * whole }`: the destructured keys (and whether each has a default), `whole` when the parameter
 * is one name (`App(props)`, read key by key) or a rest element; null when there is no such
 * function or it takes nothing.
 */
export function rootPropParams(
  program: any,
  inRoot: (start: number) => boolean,
): { keys: { name: string; hasDefault: boolean; start: number }[]; whole: boolean; start?: number } | null {
  let found: { keys: { name: string; hasDefault: boolean; start: number }[]; whole: boolean; start?: number } | null =
    null;
  walkAst(program, (n) => {
    if (
      found ||
      !(n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression') ||
      n.id?.name !== 'App' ||
      !inRoot(n.start)
    )
      return;
    const p = n.params[0];
    if (!p) return void (found = { keys: [], whole: false });
    const pattern = p.type === 'AssignmentPattern' ? p.left : p;
    if (pattern.type !== 'ObjectPattern') return void (found = { keys: [], whole: true, start: p.start });
    const keys: { name: string; hasDefault: boolean; start: number }[] = [];
    let whole = false;
    for (const prop of pattern.properties) {
      if (prop.type === 'RestElement') {
        whole = true;
        continue;
      }
      const name = prop.key?.name ?? prop.key?.value;
      if (typeof name !== 'string') continue;
      keys.push({ name, hasDefault: prop.value?.type === 'AssignmentPattern', start: prop.start });
    }
    found = { keys, whole };
  });
  return found;
}

const isPlanCall = (n: any): boolean =>
  n?.type === 'CallExpression' &&
  n.arguments.length === 2 &&
  lit(n.arguments[0]) === 'native' &&
  n.arguments[1].type === 'ObjectExpression' &&
  n.arguments[1].properties.some((p: any) => p.key && (p.key.name ?? p.key.value) === 'kind');
const isPropsCall = (n: any): boolean =>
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
function isSignalHandleInit(init: any): boolean {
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

/** Scroll offsets are read-only on native element handles. Resolve known JSX refs and const aliases. */
function elementScrollWrites(program: any, dead: Set<any>, hostRefs: any[]): any[] {
  if (!hostRefs.length) return [];
  const writes: any[] = [];
  const consts: any[] = [];
  const property = (n: any): any => (n.computed ? lit(n.property) : n.property.name);
  const visitTarget = (n: any): void => {
    if (!n) return;
    if (n.type === 'MemberExpression') {
      if (['scrollLeft', 'scrollTop'].includes(property(n))) writes.push(n);
    } else if (n.type === 'ArrayPattern') n.elements.forEach(visitTarget);
    else if (n.type === 'ObjectPattern') n.properties.forEach((p: any) => visitTarget(p.value ?? p.argument));
    else if (n.type === 'RestElement') visitTarget(n.argument);
    else if (n.type === 'AssignmentPattern') visitTarget(n.left);
  };
  walkLive(
    program,
    (n, parent) => {
      if (n.type === 'AssignmentExpression' || n.type === 'ForOfStatement' || n.type === 'ForInStatement')
        visitTarget(n.left);
      if (n.type === 'UpdateExpression') visitTarget(n.argument);
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && parent?.kind === 'const') consts.push(n);
    },
    dead,
  );
  if (!writes.length) return [];

  const scopes = new WeakMap<any, Set<string> | undefined>();
  freeReferences(program, undefined, scopes);
  const bindings = new Map<Set<string>, Map<string, any>>();
  for (const { id, init } of consts) {
    const scope = scopes.get(id);
    if (!scope) continue;
    if (!bindings.has(scope)) bindings.set(scope, new Map());
    bindings.get(scope)!.set(id.name, init);
  }
  const refs = new Map<Set<string>, Set<string>>();
  for (const id of hostRefs) {
    if (id?.type !== 'Identifier') continue;
    const scope = scopes.get(id);
    if (!scope) continue;
    if (!refs.has(scope)) refs.set(scope, new Set());
    refs.get(scope)!.add(id.name);
  }
  const isElement = (receiver: any): boolean => {
    const seen = new Set<any>();
    while (receiver?.type === 'Identifier' && !seen.has(receiver)) {
      seen.add(receiver);
      const s = scopes.get(receiver);
      receiver = s ? bindings.get(s)?.get(receiver.name) : undefined;
    }
    if (receiver?.type === 'ChainExpression') receiver = receiver.expression;
    const objScope =
      receiver?.type === 'MemberExpression' && receiver.object.type === 'Identifier'
        ? scopes.get(receiver.object)
        : undefined;
    return (
      receiver?.type === 'MemberExpression' &&
      property(receiver) === 'current' &&
      receiver.object.type === 'Identifier' &&
      Boolean(objScope && refs.get(objScope)?.has(receiver.object.name))
    );
  };
  return writes
    .filter((n) => isElement(n.object))
    .map((n) => {
      const name = property(n);
      return {
        ...issue(
          'element-scroll-write',
          name,
          `assigning to an element's \`${name}\``,
          null,
          'native element handles expose scroll offsets as read-only',
          'read the offset or keep the assignment in a web-only branch on import.meta.env.BAKE_TARGET',
        ),
        start: n.property.start,
      };
    });
}

// Search in assignment order from the end. A spread or an unknown computed key can
// replace an earlier value, so the build cannot attribute that literal to the host.
function lastRowField(record: any, name: string): any {
  for (let i = record.properties.length - 1; i >= 0; i--) {
    const field = record.properties[i];
    if (field.type !== 'Property') return;
    const key = field.computed ? lit(field.key) : (field.key.name ?? lit(field.key));
    if (key === undefined) return;
    if (String(key) === name) return field.value;
  }
}

// A compiled @for can read a style from a record in a locally constructed row array.
// Follow the row parameter to the array and the literal records passed into it.
function rowRecordStyles(component: any, possibleLoops: Set<any>, dead: Set<any>, members: WeakMap<any, any[]>): void {
  const body = component.arguments[1]?.body;
  if (!body) return;
  // Only track writes in the render body itself. Declaring a helper that captures the
  // row array does not run its writes, and the row callback has its own execution scope.
  const walkBody = (body: any, visit: (n: any) => void): void =>
    walkLive(
      body,
      (n) => {
        if (FUNCTION_TYPES.has(n.type) || n.type === 'ClassBody') return false;
        visit(n);
      },
      dead,
    );
  const scopes = new WeakMap<any, Set<string> | undefined>();
  freeReferences(component, undefined, scopes);
  const locals = new Map<
    Set<string>,
    Map<string, { initial?: any; assignments: any[]; items: any[]; otherUse?: boolean }>
  >();
  const binding = (id: any) => {
    if (id?.type !== 'Identifier') return;
    const scope = scopes.get(id);
    if (!scope) return;
    if (!locals.has(scope)) locals.set(scope, new Map());
    const names = locals.get(scope)!;
    if (!names.has(id.name)) names.set(id.name, { assignments: [], items: [] });
    return names.get(id.name);
  };
  const loops: any[] = [];
  walkBody(body, (n) => {
    if (possibleLoops.has(n)) loops.push(n);
    const variable = n.type === 'VariableDeclarator';
    if (variable || (n.type === 'AssignmentExpression' && n.operator === '=')) {
      const source = variable ? n.init : n.right;
      const local = binding(variable ? n.id : n.left);
      if (local) {
        if (variable) local.initial = source;
        else local.assignments.push(source);
        if (source?.type === 'ArrayExpression') local.items.push(...source.elements);
      }
    }
    if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression') {
      const receiver = binding(n.callee.object);
      if (receiver) {
        if (!n.callee.computed && n.callee.property.name === 'push') receiver.items.push(...n.arguments);
        else receiver.otherUse = true;
      }
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression') {
      const receiver = binding(n.left.object);
      if (receiver) receiver.otherUse = true;
    }
  });
  for (const loop of loops) {
    const render = loop.arguments[2];
    const row = binding(render?.params?.[0]);
    const source = binding(loop.arguments[0]);
    if (!row || source?.initial?.type !== 'ArrayExpression' || source.assignments.length || source.otherUse) continue;
    const records: any[] = [];
    for (const item of source.items) {
      if (!item || item.start >= loop.start) continue;
      if (item.type === 'ObjectExpression') {
        records.push(item);
        continue;
      }
      const local = binding(item);
      if (!local || local.otherUse) continue;
      // A local allocated here, or read from the cache and replaced at one construction
      // site before push. Ambiguous aliases/writes don't establish a literal record.
      const assigned = local.assignments.filter((value) => value.start < item.start);
      if (assigned.length === 0 && local.initial?.type === 'ObjectExpression') records.push(local.initial);
      if (
        assigned.length === 1 &&
        local.initial?.type !== 'ObjectExpression' &&
        assigned[0].type === 'ObjectExpression'
      )
        records.push(assigned[0]);
    }
    if (!records.length) continue;
    walkBody(render.body, (n) => {
      if (n.type !== 'MemberExpression' || n.computed || binding(n.object) !== row) return;
      const hits: any[] = [];
      for (const record of records) {
        const value = lastRowField(record, n.property.name);
        if (value?.type === 'ObjectExpression') hits.push(value);
      }
      if (hits.length) members.set(n, hits);
    });
  }
}

/**
 * Markup findings of a native bundle: every host plan the bundle still references, with the
 * slot values of its uses. Returns { issues: [{..., start}], styles: [{ css, start }], events: Set }
 * (events: the DOM events of the handlers it binds, what its manifest `requires.events`).
 */
export function markupIssues(
  program: any,
  target: string,
): { issues: any[]; styles: { css: string; start: number }[]; events: Set<string>; views: Set<string> } {
  const plans = new Map<string, { plan: any; node: any }>(); // plan variable -> { plan, node }
  const uses = new Map<string, any[]>(); // plan variable -> [values ArrayExpression]
  const refs = new Map<string, number>(); // identifier name -> reference count (outside declarators)
  const out: any[] = [],
    styles: { css: string; start: number }[] = [],
    events = new Set<string>();
  // Native views the live plans render (<bake-name> with data-bake-view): `bake build` checks each.
  const views = new Set<string>();
  const viewPlans: [string, string][] = []; // [plan variable, tag]
  const hostRefs: any[] = [];
  const components = new Map<string, Map<string, number>>(); // `defineUniversalComponent` binding -> identifier counts inside it
  const componentProps = new Set<any>();
  const rowMembers = new WeakMap<any, any[]>();
  const addStyle = (slot: any): void => {
    for (const value of rowMembers.get(slot) ?? [slot]) {
      const css = styleCss(value);
      if (css) styles.push({ css, start: value.start });
    }
  };
  const inits = new Map<string, any>(); // declared name -> initializer (signal handles, by their factory)
  const dead = deadBranches(program);
  walkLive(
    program,
    (n, parent) => {
      if (
        n.type === 'VariableDeclarator' &&
        n.id.type === 'Identifier' &&
        n.init?.type === 'CallExpression' &&
        n.init.callee?.type === 'Identifier' &&
        /defineUniversalComponent/.test(n.init.callee.name)
      ) {
        const inner = new Map<string, number>();
        const loops = new Set<any>();
        walkLive(
          n.init,
          (m, p) => {
            if (
              m.type === 'CallExpression' &&
              m.callee.type === 'Identifier' &&
              /^universalFor(?:\$\d+)?$/.test(m.callee.name)
            )
              loops.add(m);
            if (m.type === 'Identifier' && !(p?.type === 'MemberExpression' && p.property === m && !p.computed))
              inner.set(m.name, (inner.get(m.name) ?? 0) + 1);
          },
          dead,
        );
        if (loops.size) rowRecordStyles(n.init, loops, dead, rowMembers);
        components.set(n.id.name, inner);
      }
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && isPlanCall(n.init)) {
        const plan = value(n.init.arguments[1]);
        if (plan) plans.set(n.id.name, { plan, node: n.init.arguments[1] });
      }
      if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier' && n.init) inits.set(n.id.name, n.init);
      if (
        n.type === 'Identifier' &&
        !(parent?.type === 'VariableDeclarator' && parent.id === n) &&
        !(parent?.type === 'MemberExpression' && parent.property === n && !parent.computed)
      ) {
        refs.set(n.name, (refs.get(n.name) ?? 0) + 1);
      }
      if (
        n.type === 'CallExpression' &&
        n.arguments.length >= 2 &&
        n.arguments[0]?.type === 'Identifier' &&
        n.arguments[1]?.type === 'ArrayExpression'
      ) {
        const list = uses.get(n.arguments[0].name) ?? [];
        list.push(n.arguments[1]);
        uses.set(n.arguments[0].name, list);
      }
      // universalComponent('native', Type, props): a string Type is a host element; the props of a
      // component are the component's own.
      if (
        n.type === 'CallExpression' &&
        lit(n.arguments[0]) === 'native' &&
        n.arguments.length === 3 &&
        !isPlanCall(n)
      ) {
        if (isPropsCall(n.arguments[2])) componentProps.add(n.arguments[2]);
        const tag = lit(n.arguments[1]);
        if (typeof tag === 'string') {
          // Only the static keys matter here (a native view's data-bake-view marker).
          const keys: [any, null][] =
            n.arguments[2]?.type === 'ObjectExpression'
              ? n.arguments[2].properties
                  .filter((p: any) => p.type === 'Property' && !p.computed)
                  .map((p: any): [any, null] => [p.key.name ?? p.key.value, null])
              : [];
          const marked = keys.filter(([k]) => k === 'data-bake-view');
          if ((marked.length && tag.startsWith('bake-')) || VIEW_ELEMENTS.has(tag) || tag === 'bake-image')
            views.add(tag);
          for (const i of checkElement(tag, marked, [], target)) out.push({ ...i, start: n.arguments[1].start });
        }
      }
    },
    deadBranches(program),
  );
  for (const [name, { plan, node }] of plans) {
    if (!refs.get(name)) continue; // dead: every use was tree-shaken (another target's branch)
    const values = uses.get(name) ?? [];
    const ordinal = new Map<string, number>(); // tag -> hosts of that tag so far in this plan (source order)
    // `inSvg`: under an <svg> (CSS on SVG elements is checked against svg.unsupportedCss).
    const visitHost = (h: any, inSvg = false): void => {
      if (!h || typeof h !== 'object') return;
      if (Array.isArray(h)) {
        h.forEach((c) => visitHost(c, inSvg));
        return;
      }
      if (h.kind === 'host') {
        if (h.type === 'bake-image') views.add(h.type);
        const hostStyles = styles.length;
        const nth = ordinal.get(h.type) ?? 0;
        ordinal.set(h.type, nth + 1);
        const props: [string, string | null][] = Object.entries(h.props ?? {}).map(([k, v]) => [
          k,
          typeof v === 'string' ? v : null,
        ]);
        const handlers: string[] = [];
        for (const [k, slot] of h.bindings ?? []) {
          if (k === 'ref') hostRefs.push(...values.map((v) => v.elements[slot]));
          if (/^on[A-Z]/.test(k)) {
            handlers.push(k);
            // A signal handle binds an ordinary prop; as an event handler the renderer rejects it.
            for (const v of values) {
              const handler = v.elements[slot];
              if (handler?.type === 'Identifier' && isSignalHandleInit(inits.get(handler.name))) {
                out.push({
                  ...issue(
                    'event-signal-handle',
                    k,
                    `a signal handle as \`${k}\` on <${h.type}>`,
                    null,
                    'signal handles bind ordinary props, which a write updates, and an event handler is not one',
                    `a function that reads it, such as ${k}={(event) => ${handler.name}.get()(event)}`,
                  ),
                  start: handler.start,
                });
              }
            }
            continue;
          }
          // A literal slot value in every use is checked like a static prop.
          const vals = values.map((v) => v.elements[slot]);
          const same = vals.length && vals.every((v) => typeof lit(v) === 'string' && lit(v) === lit(vals[0]));
          props.push([k, same ? lit(vals[0]) : null]);
          if (k === 'style') vals.forEach(addStyle);
        }
        if (typeof h.propsSlot === 'number') {
          for (const v of values) {
            const call = v.elements[h.propsSlot];
            if (!isPropsCall(call) || componentProps.has(call)) continue;
            for (const e of call.arguments[0].elements) {
              const [op, k, val] = e.elements;
              if (lit(op) === 'spread') {
                const obj = val?.type === 'ObjectExpression' ? val : null;
                if (!obj) {
                  out.push({
                    ...issue(
                      'markup-spread',
                      'spread',
                      `a spread of props onto <${h.type}>`,
                      null,
                      'its keys are not known at build time, so they cannot be checked',
                      'pass the props one by one',
                    ),
                    start: e.start,
                  });
                  continue;
                }
                for (const p of obj.properties)
                  if (p.type === 'Property' && !p.computed)
                    props.push([p.key.name ?? lit(p.key), typeof lit(p.value) === 'string' ? lit(p.value) : null]);
                continue;
              }
              const key = lit(k);
              if (typeof key !== 'string') continue;
              if (/^on[A-Z]/.test(key)) handlers.push(key);
              else props.push([key, typeof lit(val) === 'string' ? lit(val) : null]);
              if (key === 'style') addStyle(val);
            }
          }
        }
        const typeProp = node.properties.find((p: any) => (p.key.name ?? p.key.value) === 'type');
        const at = values[0]?.start ?? typeProp?.start ?? node.start;
        const seen = new Set<string>();
        if ((h.type.startsWith('bake-') && props.some(([k]) => k === 'data-bake-view')) || VIEW_ELEMENTS.has(h.type))
          viewPlans.push([name, h.type]);
        for (const name of handlers) {
          const e = SUPPORT.events.supported[name]?.event;
          if (e) events.add(e);
        }
        for (const i of checkElement(h.type, props, handlers, target)) {
          const k = `${i.id}:${i.subject}`;
          if (!seen.has(k)) {
            seen.add(k);
            out.push({ ...i, start: at, tag: h.type, nth });
          }
        }
        if (h.props?.style) {
          const css = typeof h.props.style === 'string' ? `x { ${h.props.style} }` : null;
          if (css) styles.push({ css, start: at });
        }
        if (inSvg) {
          for (const { css, start } of styles.slice(hostStyles)) {
            for (const i of svgCssIssues(css, h.type)) {
              const k = `${i.id}:${i.subject}`;
              if (!seen.has(k)) {
                seen.add(k);
                out.push({ ...i, start, tag: h.type, nth });
              }
            }
          }
        }
      }
      const under = inSvg || (h.kind === 'host' && h.type === 'svg');
      for (const v of Object.values(h)) if (v && typeof v === 'object') visitHost(v, under);
    };
    visitHost(plan);
  }
  // A view plan counts when something live renders it: a reference outside component definitions,
  // or inside a component that is itself referenced (an imported, never rendered component keeps
  // its definition call in the bundle, not its use).
  const used = (name: string): boolean => (refs.get(name) ?? 0) - (components.get(name)?.get(name) ?? 0) > 0;
  for (const [plan, tag] of viewPlans) {
    let inside = 0,
      live = false;
    for (const [comp, ids] of components) {
      const c = ids.get(plan) ?? 0;
      if (!c) continue;
      inside += c;
      if (used(comp)) live = true;
    }
    if (live || (refs.get(plan) ?? 0) > inside) views.add(tag);
  }
  out.push(
    ...elementScrollWrites(program, dead, hostRefs),
    ...listIssues(program),
    ...octanePrimitiveIssues(program, dead, addStyle),
  );
  return { issues: out, styles, events, views };
}

const OCTANE_PRIMITIVE_PROPS = new Set([
  'children',
  'class',
  'className',
  'style',
  'nativeID',
  'testID',
  'accessibilityLabel',
  'accessibilityHint',
  'accessibilityRole',
  'accessibilityState',
  'key',
]);
const OCTANE_TEXT_PROPS = new Set([...OCTANE_PRIMITIVE_PROPS, 'numberOfLines']);
const OCTANE_IMAGE_PROPS = new Set(
  [...OCTANE_PRIMITIVE_PROPS]
    .filter((name) => name !== 'children')
    .concat('alt', 'source', 'resizeMode', 'onLoad', 'onError'),
);
// A View's ref is its ViewRef (setTransform, setOpacity: view-ref.js).
const OCTANE_VIEW_PROPS = new Set([...OCTANE_PRIMITIVE_PROPS, 'ref', 'onLayout', 'aria-hidden']);
const OCTANE_SAFE_AREA_VIEW_PROPS = new Set([...OCTANE_VIEW_PROPS, 'edges']);

export function checkImageSourceSyntax(node: any): void {
  if (node?.type === 'ArrayExpression') imageSource([]);
  if (node?.type === 'ObjectExpression') {
    const [uri] = node.properties;
    if (
      node.properties.length !== 1 ||
      uri?.type !== 'Property' ||
      uri.kind !== 'init' ||
      (uri.computed ? lit(uri.key) : (uri.key.name ?? lit(uri.key))) !== 'uri'
    )
      imageSource({});
    const value = lit(uri.value);
    if (value !== undefined) imageSource({ uri: value });
  } else {
    imageSource(lit(node));
  }
}

const safeAreaEdgesDiagnostic = `[safe-area-edges] ${safeAreaEdgesGuide}`;

export function checkSafeAreaEdgesSyntax(node: any, isEdge = false): void {
  if (!node) {
    if (isEdge) throw new Error(safeAreaEdgesDiagnostic);
    return;
  }
  if (node.type === 'ArrayExpression' && !isEdge) {
    for (const item of node.elements) {
      if (item?.type === 'SpreadElement') checkSafeAreaEdgesSyntax(item.argument);
      else checkSafeAreaEdgesSyntax(item, true);
    }
    return;
  }
  if (node.type === 'ConditionalExpression') {
    checkSafeAreaEdgesSyntax(node.consequent, isEdge);
    checkSafeAreaEdgesSyntax(node.alternate, isEdge);
    return;
  }
  const value = lit(node);
  if (
    value !== undefined
      ? !isEdge || !isSafeAreaEdge(value)
      : ['ObjectExpression', 'ArrayExpression', 'FunctionExpression', 'ArrowFunctionExpression'].includes(node.type)
  ) {
    throw new Error(safeAreaEdgesDiagnostic);
  }
}

function octanePrimitiveIssues(program: any, dead: Set<any>, addStyle: (slot: any) => void): any[] {
  const components = new Map<string, string>();
  walkAst(program, (node) => {
    if (node.type !== 'VariableDeclarator' || node.id.type !== 'Identifier' || node.init?.type !== 'CallExpression')
      return;
    const [target, component] = node.init.arguments;
    if (lit(target) !== 'native' || component?.type !== 'FunctionExpression') return;
    if (component.id?.name === 'BakeNativeContainer') components.set(node.id.name, 'View');
    if (component.id?.name === 'BakeNativeSafeAreaView') components.set(node.id.name, 'SafeAreaView');
    if (component.id?.name === 'BakeNativeText') components.set(node.id.name, 'Text');
    if (component.id?.name === 'BakeNativeImage') components.set(node.id.name, 'Image');
  });
  const out: any[] = [];
  if (components.size === 0) return out;
  walkLive(
    program,
    (node) => {
      if (node.type !== 'CallExpression' || node.arguments.length !== 3) return;
      const [target, component, props] = node.arguments;
      if (lit(target) !== 'native' || component.type !== 'Identifier' || !isPropsCall(props)) return;
      const tag = components.get(component.name);
      if (!tag) return;
      const allowed =
        tag === 'Image'
          ? OCTANE_IMAGE_PROPS
          : tag === 'SafeAreaView'
            ? OCTANE_SAFE_AREA_VIEW_PROPS
            : tag === 'View'
              ? OCTANE_VIEW_PROPS
              : OCTANE_TEXT_PROPS;
      for (const entry of props.arguments[0].elements) {
        const [op, key, value] = entry.elements;
        const name = lit(key);
        if (lit(op) === 'spread') {
          out.push({
            ...issue(
              'markup-spread',
              'spread',
              `a spread of props onto <${tag}>`,
              null,
              'its keys are not known at build time',
              'pass the props one by one',
            ),
            start: entry.start,
            tag,
            nth: 0,
          });
        } else if (typeof name === 'string' && !allowed.has(name)) {
          out.push({
            ...issue(
              `${tag.toLowerCase()}-prop-unknown`,
              name,
              `the prop \`${name}\` on <${tag}>`,
              null,
              `Octane ${tag} does not use it`,
              name === 'ref'
                ? `wrap the <${tag}> in a <View> and put the ref on that View`
                : `use ${[...allowed].join(', ')}`,
            ),
            start: entry.start,
            tag,
            nth: 0,
          });
        } else if (tag === 'SafeAreaView' && name === 'edges') {
          try {
            checkSafeAreaEdgesSyntax(value);
          } catch (e: any) {
            out.push({ id: 'safe-area-edges', subject: name, message: e.message, start: entry.start, tag, nth: 0 });
          }
        } else if (tag === 'SafeAreaView' && name === 'style') {
          addStyle(value);
        } else if (tag === 'Image') {
          try {
            const v = lit(value);
            if (name === 'resizeMode' && v != null) imageFit(v);
            if (name === 'source') checkImageSourceSyntax(value);
            if (name === 'alt' && v != null && typeof v !== 'string') throw new Error('Pass text to alt.');
          } catch (e: any) {
            out.push({ id: 'image-prop-value', subject: name, message: e.message, start: entry.start, tag, nth: 0 });
          }
        }
      }
    },
    dead,
  );
  return out;
}

// ---------------------------------------------------------------- List

// Static checks for Octane list props. The first render also checks the page layout in list-layout.ts.
export const LIST_RULES: Record<string, [string, string]> = {
  'list-variable-height': [
    'List lays out rows of one fixed height (rows of different heights land in the wrong place)',
    'a number `itemHeight` known at build time and rows exactly that tall',
  ],
  'list-nested-scroll': [
    'an unstyled List follows the page scroll (inside an inner scroll container it computes its window from the wrong offset and leaves rows blank)',
    'give List its own height or remove the scrolling parent',
  ],
  'list-grid': [
    'List lays out one column (a grid or a wrapped row list places its slots wrongly)',
    'one row per item; group items into one row component yourself',
  ],
  'list-prop-unknown': [
    'List does not support this prop',
    'only data, itemHeight, renderItem, renderSlot, overscan, initialCount, poolSize, class, className, style',
  ],
};
const LIST_PROPS = new Set([
  'data',
  'className',
  'poolSize',
  'itemHeight',
  'renderItem',
  'renderSlot',
  'overscan',
  'initialCount',
  'class',
  'style',
  'key',
]);
// Props of other list APIs that mean a v0.1 limit, not a typo.
const LIST_LIMIT_PROPS: Record<string, string> = {
  estimatedItemHeight: 'list-variable-height',
  getItemHeight: 'list-variable-height',
  itemSize: 'list-variable-height',
  getItemLayout: 'list-variable-height',
  estimatedItemSize: 'list-variable-height',
  numColumns: 'list-grid',
  columns: 'list-grid',
  columnCount: 'list-grid',
  horizontal: 'list-grid',
  grid: 'list-grid',
  scrollContainer: 'list-nested-scroll',
  scrollParent: 'list-nested-scroll',
  customScrollParent: 'list-nested-scroll',
};

const listIssue = (id: string, what: string, subject: string, start: number) => {
  const [why, instead] = LIST_RULES[id];
  return { ...issue(id, subject, what, null, why, instead), start, tag: 'List', nth: 0 };
};

/** The number a build-time constant expression evaluates to (literals, `const` names, + - * /), else undefined. */
export function constNumber(n: any, initializer: (id: any) => any, depth = 0): number | undefined {
  if (!n || depth > 16) return undefined;
  if (['ParenthesizedExpression', 'TSAsExpression', 'TSSatisfiesExpression'].includes(n.type))
    return constNumber(n.expression, initializer, depth + 1);
  if (n.type === 'Literal') return typeof n.value === 'number' ? n.value : undefined;
  if (n.type === 'Identifier') return constNumber(initializer(n), initializer, depth + 1);
  if (n.type === 'UnaryExpression' && ['-', '+'].includes(n.operator)) {
    const v = constNumber(n.argument, initializer, depth + 1);
    return v === undefined ? v : n.operator === '-' ? -v : v;
  }
  if (n.type === 'BinaryExpression' && ['+', '-', '*', '/'].includes(n.operator)) {
    const a = constNumber(n.left, initializer, depth + 1),
      b = constNumber(n.right, initializer, depth + 1);
    if (a === undefined || b === undefined) return undefined;
    return n.operator === '+' ? a + b : n.operator === '-' ? a - b : n.operator === '*' ? a * b : a / b;
  }
  return undefined;
}

/** List uses of the bundle whose props break a v0.1 limit. */
export function listIssues(program: any): any[] {
  const lists = new Set<string>(); // bundle names of @bake-native/octane's List
  // name -> init of the bindings declared once and never assigned again (the bundler may turn a
  // module's `const` into a `var` when it wraps the module, so any kind counts).
  const consts = new Map<string, any>();
  const ambiguous = new Set<string>();
  walkAst(program, (n) => {
    if (n.type === 'VariableDeclarator' && n.id.type === 'Identifier') {
      if (consts.has(n.id.name) || !n.init) ambiguous.add(n.id.name);
      else consts.set(n.id.name, n.init);
    }
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') ambiguous.add(n.left.name);
    if (n.type === 'UpdateExpression' && n.argument.type === 'Identifier') ambiguous.add(n.argument.name);
  });
  for (const name of ambiguous) consts.delete(name);
  walkAst(program, (n) => {
    // const List = defineUniversalComponent('native', function BakeList(props) {...}, ...)
    if (
      n.type === 'VariableDeclarator' &&
      n.id.type === 'Identifier' &&
      n.init?.type === 'CallExpression' &&
      lit(n.init.arguments[0]) === 'native' &&
      n.init.arguments[1]?.type === 'FunctionExpression' &&
      n.init.arguments[1].id?.name === 'BakeList'
    )
      lists.add(n.id.name);
  });
  const out: any[] = [];
  if (!lists.size) return out;
  walkLive(
    program,
    (n) => {
      if (n.type !== 'CallExpression' || lit(n.arguments[0]) !== 'native' || n.arguments.length !== 3) return;
      if (n.arguments[1]?.type !== 'Identifier' || !lists.has(n.arguments[1].name)) return;
      const call = n.arguments[2];
      if (!isPropsCall(call)) return;
      let height: any = null;
      for (const e of call.arguments[0].elements) {
        const [op, k, val] = e.elements;
        if (lit(op) === 'spread') {
          out.push({
            ...issue(
              'markup-spread',
              'spread',
              'a spread of props onto <List>',
              null,
              'its keys are not known at build time, so they cannot be checked',
              'pass the props one by one',
            ),
            start: e.start,
            tag: 'List',
            nth: 0,
          });
          continue;
        }
        const key = lit(k);
        if (typeof key !== 'string') continue;
        if (key === 'itemHeight') {
          height = val;
          continue;
        }
        if (LIST_LIMIT_PROPS[key]) out.push(listIssue(LIST_LIMIT_PROPS[key], `\`${key}\` on <List>`, key, e.start));
        else if (!LIST_PROPS.has(key))
          out.push(listIssue('list-prop-unknown', `the prop \`${key}\` on <List>`, key, e.start));
      }
      if (!height) {
        out.push(listIssue('list-variable-height', 'a <List> without `itemHeight`', 'itemHeight', n.start));
      } else if (FUNCTION_TYPES.has(height.type)) {
        out.push(
          listIssue(
            'list-variable-height',
            'a function `itemHeight` (a height per row) on <List>',
            'itemHeight',
            height.start,
          ),
        );
      } else {
        const v = constNumber(height, (id) => consts.get(id.name));
        if (v === undefined)
          out.push(
            listIssue(
              'list-variable-height',
              'an `itemHeight` not known at build time on <List>',
              'itemHeight',
              height.start,
            ),
          );
        else if (!(Number.isFinite(v) && v > 0))
          out.push(listIssue('list-variable-height', `\`itemHeight={${v}}\` on <List>`, 'itemHeight', height.start));
      }
    },
    deadBranches(program),
  );
  return out;
}

// ---------------------------------------------------------------- Header icons

/** The SF Symbol names a Header item may use: name -> { path, segoe } (header-icons.json). */
export const HEADER_ICONS: Record<string, any> = readCoreJson('src/header-icons.json').icons;

/** Targets that draw any SF Symbol themselves. */
const SF_TARGETS = new Set(['ios', 'mac']);
const ITEM_PROPS = new Set(['leftItems', 'rightItems']);

/**
 * `systemImage` names of Header items (`leftItems` / `rightItems`) that have no icon on
 * `target`: [{ id: 'header-icon', ..., start }]. Literal names are checked where the items are
 * written (an array literal in the prop, or a const it names, through conditionals); a name
 * computed at run time is not known at build time and is not checked.
 */
export function headerIconIssues(
  program: any,
  target: string,
): { id: string; subject: string; start: number; message: string }[] {
  if (SF_TARGETS.has(target)) return [];
  const out: { id: string; subject: string; start: number; message: string }[] = [];
  const dead = deadBranches(program);
  const seen = new Set<any>();
  // Declarations a name resolves to: the innermost enclosing statement list (or function
  // parameter list: unknown) that declares it.
  const resolve = (name: string, stack: any[]): any => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const s = stack[i];
      if (FUNCTION_TYPES.has(s.type) && s.params.some((p: any) => patternNames(p).includes(name))) return null;
      const body = s.type === 'Program' || s.type === 'BlockStatement' || s.type === 'StaticBlock' ? s.body : null;
      for (const st of body ?? []) {
        const d = st?.type === 'ExportNamedDeclaration' ? st.declaration : st;
        if (d?.type !== 'VariableDeclaration') continue;
        for (const x of d.declarations) if (x.id.type === 'Identifier' && x.id.name === name) return x.init;
      }
    }
    return null;
  };
  const report = (node: any): void => {
    if (seen.has(node)) return;
    seen.add(node);
    const name = node.type === 'Literal' ? node.value : node.quasis[0].value.cooked;
    if (Object.hasOwn(HEADER_ICONS, name)) return;
    out.push({
      id: 'header-icon',
      subject: name,
      start: node.start,
      message:
        `the SF Symbol \`${name}\` of a Header item is not supported on ${target}: ${target} has no SF Symbols, and ` +
        `@bake-native/core/host (header-icons.json) has no icon for it. Instead: one of its names (${Object.keys(HEADER_ICONS).slice(0, 8).join(', ')}, ...), ` +
        `or a \`title\` without \`systemImage\` (header-icon).`,
    });
  };
  // Every literal string an expression can evaluate to (through conditionals and consts).
  const names = (n: any, stack: any[], depth: number): void => {
    if (!n || depth > 16) return;
    if (typeof lit(n) === 'string') return report(n);
    if (n.type === 'ConditionalExpression') {
      names(n.consequent, stack, depth + 1);
      names(n.alternate, stack, depth + 1);
    } else if (n.type === 'LogicalExpression') {
      names(n.left, stack, depth + 1);
      names(n.right, stack, depth + 1);
    } else if (n.type === 'Identifier') names(resolve(n.name, stack), stack, depth + 1);
  };
  // The items of a leftItems / rightItems value.
  const items = (n: any, stack: any[], depth: number): void => {
    if (!n || depth > 16) return; // also ends a cycle of consts
    switch (n.type) {
      case 'ArrayExpression':
        for (const e of n.elements) items(e?.type === 'SpreadElement' ? e.argument : e, stack, depth + 1);
        return;
      case 'ConditionalExpression':
        items(n.consequent, stack, depth + 1);
        items(n.alternate, stack, depth + 1);
        return;
      case 'LogicalExpression':
        items(n.left, stack, depth + 1);
        items(n.right, stack, depth + 1);
        return;
      case 'Identifier':
        items(resolve(n.name, stack), stack, depth + 1);
        return;
      case 'ObjectExpression':
        for (const p of n.properties) {
          if (p.type === 'Property' && !p.computed && (p.key.name ?? lit(p.key)) === 'systemImage')
            names(p.value, stack, depth + 1);
        }
    }
  };
  const stack: any[] = [];
  const walk = (node: any): void => {
    if (!node || typeof node.type !== 'string' || dead.has(node)) return;
    // <Header leftItems={...}>: a component prop (`['set', 'rightItems', value]` in a
    // native bundle) or an object property (the web's props object).
    if (
      node.type === 'ArrayExpression' &&
      node.elements.length === 3 &&
      lit(node.elements[0]) === 'set' &&
      ITEM_PROPS.has(lit(node.elements[1]))
    ) {
      items(node.elements[2], stack, 0);
    } else if (node.type === 'Property' && !node.computed && ITEM_PROPS.has(node.key.name ?? lit(node.key))) {
      items(node.value, stack, 0);
    }
    stack.push(node);
    for (const k in node) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v.type === 'string') walk(v);
    }
    stack.pop();
  };
  walk(program);
  return out;
}

// ---------------------------------------------------------------- escape hatch

// True when an `bake-allow <id>` comment (// in JS, /* */ in CSS) names `id` on `line`, or alone
// on the line above.
export function allowed(text: string, line: number, id: string): boolean {
  const lines = text.split(/\r?\n/);
  const names = (s: string | undefined): string[] =>
    [...(s ?? '').matchAll(/bake-allow\s+([\w-]+(?:[\s,]+[\w-]+)*)/g)].flatMap((m) => m[1].split(/[\s,]+/));
  if (names(lines[line - 1]).includes(id)) return true;
  const above = lines[line - 2];
  return /^\s*(\/\/|\/\*|\{\/\*)\s*bake-allow\b/.test(above ?? '') && names(above).includes(id);
}

// ---------------------------------------------------------------- generated declarations

/** native-globals.d.ts: the globals a native bundle may use (no DOM). */
export function nativeGlobalsDts(): string {
  const g = SUPPORT.globals;
  return `// Generated by tools/native-support.ts from native-support.json. Do not edit.
// Globals of the native targets (Hermes + the BakeNative runtime), for type-checking native code
// without the DOM lib: \`"lib": ["ES2022"]\`, \`"types": ["@bake-native/core/native-globals"]\`
// (@bake-native/core/tsconfig.native.json). Using \`window\`, \`location\`, ... is then a type
// error, as it is a build error in \`bake build\`.

interface Console {
${g.console.map((m: string) => `  ${m}(...data: unknown[]): void;`).join('\n')}
}
declare var console: Console;

declare function setTimeout<A extends unknown[]>(handler: (...args: A) => void, timeout?: number, ...args: A): number;
declare function setInterval<A extends unknown[]>(handler: (...args: A) => void, timeout?: number, ...args: A): number;
declare function clearTimeout(id: number | undefined): void;
declare function clearInterval(id: number | undefined): void;
declare function requestAnimationFrame(callback: (time: number) => void): number;
declare function cancelAnimationFrame(id: number): void;
declare function queueMicrotask(callback: () => void): void;
declare function atob(data: string): string;
declare function btoa(data: string): string;
declare var performance: { now(): number };

interface TextEncoder { encode(input?: string): Uint8Array; readonly encoding: string }
declare var TextEncoder: { new (): TextEncoder; prototype: TextEncoder };
interface TextDecoder { decode(input?: ArrayBufferView | ArrayBuffer, options?: { stream?: boolean }): string; readonly encoding: string }
declare var TextDecoder: { new (label?: string): TextDecoder; prototype: TextDecoder };

// Native fetch supports buffered request bodies and byte streams on fetched responses.
type BodyInit = string | ArrayBuffer | ArrayBufferView | Blob | URLSearchParams | FormData;
type HeadersInit = Headers | [string, string][] | Record<string, string>;
interface Headers {
  append(name: string, value: string): void; delete(name: string): void; get(name: string): string | null;
  getSetCookie(): string[]; has(name: string): boolean; set(name: string, value: string): void;
  forEach(callback: (value: string, key: string, parent: Headers) => void, thisArg?: unknown): void;
  entries(): IterableIterator<[string, string]>; keys(): IterableIterator<string>; values(): IterableIterator<string>;
  [Symbol.iterator](): IterableIterator<[string, string]>;
}
declare var Headers: { new (init?: HeadersInit): Headers; prototype: Headers };
interface FetchByteStream extends AsyncIterable<Uint8Array> {
  readonly locked: boolean; cancel(reason?: unknown): Promise<void>;
  getReader(): { read(): Promise<IteratorResult<Uint8Array, undefined>>; cancel(reason?: unknown): Promise<void>; releaseLock(): void };
}
interface Body {
  readonly bodyUsed: boolean;
  readonly body: FetchByteStream | null;
  text(): Promise<string>; json(): Promise<any>; arrayBuffer(): Promise<ArrayBuffer>; bytes(): Promise<Uint8Array>; blob(): Promise<Blob>;
}
interface RequestInit {
  stream?: boolean; method?: string; headers?: HeadersInit; body?: BodyInit | null; signal?: AbortSignal | null; redirect?: 'follow' | 'error';
  credentials?: 'omit' | 'same-origin' | 'include'; mode?: 'cors' | 'no-cors' | 'same-origin'; cache?: string;
  referrerPolicy?: string; integrity?: string; keepalive?: boolean;
}
interface Request extends Body {
  readonly url: string; readonly method: string; readonly headers: Headers; readonly signal: AbortSignal; readonly redirect: string;
  readonly credentials: string; readonly mode: string; readonly cache: string; readonly integrity: string; readonly keepalive: boolean;
  clone(): Request;
}
declare var Request: { new (input: string | URL | Request, init?: RequestInit): Request; prototype: Request };
interface ResponseInit { status?: number; statusText?: string; headers?: HeadersInit }
interface Response extends Body {
  readonly status: number; readonly ok: boolean; readonly statusText: string; readonly headers: Headers;
  readonly type: 'basic' | 'default' | 'error'; readonly url: string; readonly redirected: boolean;
  clone(): Response;
}
declare var Response: {
  new (body?: BodyInit | null, init?: ResponseInit): Response; prototype: Response;
  error(): Response; json(data: unknown, init?: ResponseInit): Response; redirect(url: string | URL, status?: number): Response;
};
declare function fetch(input: string | URL | Request, init?: RequestInit): Promise<Response>;
interface WebSocketEvents {
  open: { type: 'open' }; error: { type: 'error' };
  message: { type: 'message'; data: any; origin: string };
  close: { type: 'close'; code: number; reason: string; wasClean: boolean };
}
type WebSocketListener<K extends keyof WebSocketEvents> = (this: WebSocket, event: WebSocketEvents[K] & { target: WebSocket; currentTarget: WebSocket }) => void;
interface WebSocketStates { readonly CONNECTING: 0; readonly OPEN: 1; readonly CLOSING: 2; readonly CLOSED: 3 }
interface WebSocket extends WebSocketStates {
  readonly url: string; readonly readyState: number; readonly protocol: string; readonly extensions: string;
  readonly bufferedAmount: number; binaryType: 'blob' | 'arraybuffer';
  onopen: WebSocketListener<'open'> | null; onmessage: WebSocketListener<'message'> | null;
  onerror: WebSocketListener<'error'> | null; onclose: WebSocketListener<'close'> | null;
  send(data: string | ArrayBuffer | ArrayBufferView | Blob): void; close(code?: number, reason?: string): void;
  addEventListener<K extends keyof WebSocketEvents>(type: K, listener: WebSocketListener<K>, options?: { once?: boolean }): void;
  removeEventListener<K extends keyof WebSocketEvents>(type: K, listener: WebSocketListener<K>): void;
}
declare var WebSocket: WebSocketStates & { new (url: string | URL, protocols?: string | string[]): WebSocket; prototype: WebSocket };
interface AbortSignal {
  readonly aborted: boolean; readonly reason: any; onabort: ((event: { type: 'abort' }) => void) | null; throwIfAborted(): void;
  addEventListener(type: 'abort', listener: (event: { type: 'abort' }) => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'abort', listener: (event: { type: 'abort' }) => void): void;
}
declare var AbortSignal: { prototype: AbortSignal; abort(reason?: any): AbortSignal; timeout(ms: number): AbortSignal; any(signals: Iterable<AbortSignal>): AbortSignal };
interface AbortController { readonly signal: AbortSignal; abort(reason?: any): void }
declare var AbortController: { new (): AbortController; prototype: AbortController };
// CloseWatcher (close-watcher.js): Android's back, Escape and other close requests. Unlike
// Chromium, cancel is always cancelable and watchers are never grouped.
interface CloseWatcherEvent { readonly type: 'cancel' | 'close'; readonly cancelable: boolean; readonly defaultPrevented: boolean; readonly target: CloseWatcher; preventDefault(): void }
interface CloseWatcher {
  oncancel: ((event: CloseWatcherEvent) => void) | null; onclose: ((event: CloseWatcherEvent) => void) | null;
  requestClose(): void; close(): void; destroy(): void;
  addEventListener(type: 'cancel' | 'close', listener: (event: CloseWatcherEvent) => void, options?: { once?: boolean; signal?: AbortSignal }): void;
  removeEventListener(type: 'cancel' | 'close', listener: (event: CloseWatcherEvent) => void): void;
}
declare var CloseWatcher: { new (options?: { signal?: AbortSignal }): CloseWatcher; prototype: CloseWatcher };
interface DOMException extends Error { readonly name: string; readonly code: number }
declare var DOMException: { new (message?: string, name?: string): DOMException; prototype: DOMException; readonly ABORT_ERR: 20; readonly TIMEOUT_ERR: 23 };
interface URLSearchParams {
  readonly size: number; append(name: string, value: string): void; delete(name: string, value?: string): void;
  get(name: string): string | null; getAll(name: string): string[]; has(name: string, value?: string): boolean;
  set(name: string, value: string): void; sort(): void; toString(): string;
  forEach(callback: (value: string, key: string, parent: URLSearchParams) => void, thisArg?: unknown): void;
  entries(): IterableIterator<[string, string]>; keys(): IterableIterator<string>; values(): IterableIterator<string>;
  [Symbol.iterator](): IterableIterator<[string, string]>;
}
declare var URLSearchParams: { new (init?: string | [string, string][] | Record<string, string> | URLSearchParams): URLSearchParams; prototype: URLSearchParams };
interface URL {
  href: string; readonly origin: string; protocol: string; username: string; password: string; host: string; hostname: string;
  port: string; pathname: string; search: string; readonly searchParams: URLSearchParams; hash: string; toString(): string; toJSON(): string;
}
declare var URL: { new (url: string | URL, base?: string | URL): URL; prototype: URL; canParse(url: string | URL, base?: string | URL): boolean; parse(url: string | URL, base?: string | URL): URL | null };
interface Blob { readonly size: number; readonly type: string; slice(start?: number, end?: number, type?: string): Blob; text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer>; bytes(): Promise<Uint8Array> }
type BlobPart = string | ArrayBuffer | ArrayBufferView | Blob;
declare var Blob: { new (parts?: BlobPart[], options?: { type?: string }): Blob; prototype: Blob };
interface File extends Blob { readonly name: string; readonly lastModified: number }
declare var File: { new (parts: BlobPart[], name: string, options?: { type?: string; lastModified?: number }): File; prototype: File };
type FormDataEntryValue = string | File;
interface FormData {
  append(name: string, value: string | Blob): void; append(name: string, blob: Blob, filename?: string): void;
  set(name: string, value: string | Blob): void; set(name: string, blob: Blob, filename?: string): void;
  delete(name: string): void; has(name: string): boolean; get(name: string): FormDataEntryValue | null;
  getAll(name: string): FormDataEntryValue[]; entries(): IterableIterator<[string, FormDataEntryValue]>;
  keys(): IterableIterator<string>; values(): IterableIterator<FormDataEntryValue>;
  [Symbol.iterator](): IterableIterator<[string, FormDataEntryValue]>;
  forEach(callback: (value: FormDataEntryValue, key: string, parent: FormData) => void, thisArg?: unknown): void;
}
declare var FormData: { new (): FormData; prototype: FormData };
type FileReaderEventType = 'loadstart' | 'progress' | 'load' | 'error' | 'abort' | 'loadend';
type FileReaderListener = (event: { type: FileReaderEventType; target: FileReader; currentTarget: FileReader; loaded: number; total: number; lengthComputable: boolean }) => void;
interface FileReaderStates { readonly EMPTY: 0; readonly LOADING: 1; readonly DONE: 2 }
interface FileReader extends FileReaderStates {
  readonly readyState: 0 | 1 | 2; readonly result: string | ArrayBuffer | null; readonly error: Error | null;
  readAsArrayBuffer(blob: Blob): void; readAsText(blob: Blob, encoding?: string): void;
  readAsDataURL(blob: Blob): void; readAsBinaryString(blob: Blob): void; abort(): void;
  onloadstart: FileReaderListener | null; onprogress: FileReaderListener | null; onload: FileReaderListener | null;
  onerror: FileReaderListener | null; onabort: FileReaderListener | null; onloadend: FileReaderListener | null;
  addEventListener(type: FileReaderEventType, listener: FileReaderListener, options?: { once?: boolean }): void;
  removeEventListener(type: FileReaderEventType, listener: FileReaderListener): void;
}
declare var FileReader: FileReaderStates & { new (): FileReader; prototype: FileReader };

// crypto (web-crypto.js): random values from the OS CSPRNG; no crypto.subtle.
type BakeIntegerArray = Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array | BigInt64Array | BigUint64Array;
interface Crypto { getRandomValues<T extends BakeIntegerArray>(array: T): T; randomUUID(): \`\${string}-\${string}-\${string}-\${string}-\${string}\` }
declare var crypto: Crypto;

// alert / confirm / prompt (dialogs.js): the platform's system dialog. They do not block on
// native, so they return a Promise: await alert(x), if (await confirm(x)), await prompt(x) (global-confirm-sync).
declare function alert(message?: unknown): Promise<void>;
declare function confirm(message?: unknown): Promise<boolean>;
declare function prompt(message?: unknown, defaultValue?: unknown): Promise<string | null>;

// visualViewport (visual-viewport.js): the visible viewport (shrinking when the on-screen keyboard opens).
interface VisualViewportEvent { readonly type: 'resize' | 'scroll'; readonly target: VisualViewport; readonly currentTarget: VisualViewport | null; readonly timeStamp: number }
interface VisualViewport {
  readonly width: number;
  readonly height: number;
  readonly offsetLeft: number;
  readonly offsetTop: number;
  readonly pageLeft: number;
  readonly pageTop: number;
  readonly scale: number;
  onresize: ((event: VisualViewportEvent) => void) | null;
  onscroll: ((event: VisualViewportEvent) => void) | null;
  addEventListener(type: 'resize' | 'scroll', listener: (event: VisualViewportEvent) => void, options?: boolean | { capture?: boolean; once?: boolean }): void;
  removeEventListener(type: 'resize' | 'scroll', listener: (event: VisualViewportEvent) => void, options?: boolean | { capture?: boolean }): void;
}
declare var visualViewport: VisualViewport;

// document.visibilityState / hidden / visibilitychange (visibility.js): the app in the foreground
// or the background, as a tab is visible or hidden. The first render always sees "visible".
interface BakeVisibilityChangeEvent { readonly type: 'visibilitychange'; readonly target: BakeDocument; readonly timeStamp: number }
// document's pointerdown (document-pointer.js): a press anywhere in the page. Its capture listeners
// run before the elements' and its other listeners after them, as on the web.
interface BakeDocumentPointerEvent { readonly type: 'pointerdown'; readonly target: BakeElement; readonly currentTarget: BakeDocument; readonly button: number; readonly pointerId: number; readonly pointerType: string; readonly clientX: number; readonly clientY: number; readonly timeStamp: number; readonly defaultPrevented: boolean; preventDefault(): void; stopPropagation(): void; stopImmediatePropagation(): void }
interface BakeDocument {
  readonly visibilityState: 'visible' | 'hidden';
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', listener: (event: BakeVisibilityChangeEvent) => void, options?: boolean | { capture?: boolean; once?: boolean }): void;
  addEventListener(type: 'pointerdown', listener: (event: BakeDocumentPointerEvent) => void, options?: boolean | { capture?: boolean; once?: boolean }): void;
  removeEventListener(type: 'visibilitychange', listener: (event: BakeVisibilityChangeEvent) => void, options?: boolean | { capture?: boolean }): void;
  removeEventListener(type: 'pointerdown', listener: (event: BakeDocumentPointerEvent) => void, options?: boolean | { capture?: boolean }): void;
}

// Element handles (a native element's ref, an event's target): synchronous reads of the core's
// layout and focus (host-runtime.js). getComputedStyle answers the listed properties only.
interface BakeRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly top: number; readonly left: number; readonly right: number; readonly bottom: number }
interface BakeEventListenerOptions { capture?: boolean; once?: boolean }
interface BakeElement {
  readonly id: number;
  getBoundingClientRect(): BakeRect; getClientRects(): BakeRect[];
  readonly offsetLeft: number; readonly offsetTop: number; readonly offsetWidth: number; readonly offsetHeight: number; readonly offsetParent: BakeElement | null;
  readonly clientLeft: number; readonly clientTop: number; readonly clientWidth: number; readonly clientHeight: number;
  readonly scrollLeft: number; readonly scrollTop: number; readonly scrollWidth: number; readonly scrollHeight: number;
  focus(): void; blur(): void; contains(other: BakeElement | null): boolean;
  addEventListener(type: string, listener: (event: any) => void, options?: boolean | BakeEventListenerOptions): void;
  removeEventListener(type: string, listener: (event: any) => void, options?: boolean | BakeEventListenerOptions): void;
  readonly ownerDocument: { readonly activeElement: BakeElement | null };
}
type BakeComputedStyle = { readonly [K in ${COMPUTED_STYLE_KEYS}]: string } & { getPropertyValue(name: string): string };
declare function getComputedStyle(element: BakeElement): BakeComputedStyle;
interface BakeStyleDeclaration {
  [property: string]: any;
  cssText: string;
  setProperty(name: string, value: string | null): void;
  removeProperty(name: string): string;
  getPropertyValue(name: string): string;
}
/** html / body: what JS sets on them (classes, id, attributes, inline style) styles the page. */
interface BakePageElement {
  readonly tagName: 'HTML' | 'BODY';
  id: string;
  className: string;
  readonly classList: { add(...t: string[]): void; remove(...t: string[]): void; toggle(t: string, force?: boolean): boolean;
    contains(t: string): boolean; replace(a: string, b: string): boolean; item(i: number): string | null; readonly length: number; readonly value: string };
  readonly style: BakeStyleDeclaration;
  setAttribute(name: string, value: string): void; getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean; removeAttribute(name: string): void;
}
declare var document: BakeDocument & { readonly activeElement: BakeElement | null; readonly documentElement: BakePageElement; readonly body: BakePageElement };

interface WorkerOptions { type?: 'classic' | 'module'; name?: string }
interface WorkerMessageEvent<T = any> {
  readonly type: 'message';
  readonly data: T;
  readonly origin: string;
  readonly lastEventId: string;
  readonly target: Worker;
  readonly currentTarget: Worker;
}
interface WorkerErrorEvent {
  readonly type: 'error';
  readonly message: string;
  readonly filename: string;
  readonly lineno: number;
  readonly colno: number;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
}
interface Worker {
  onmessage: ((event: WorkerMessageEvent) => void) | null;
  onmessageerror: ((event: WorkerMessageEvent) => void) | null;
  onerror: ((event: WorkerErrorEvent) => void) | null;
  postMessage(message: unknown, transfer?: ArrayBuffer[] | { transfer?: ArrayBuffer[] }): void;
  terminate(): void;
  addEventListener(type: 'message' | 'messageerror', listener: (event: WorkerMessageEvent) => void, options?: { once?: boolean }): void;
  addEventListener(type: 'error', listener: (event: WorkerErrorEvent) => void, options?: { once?: boolean }): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: any) => void): void;
}
declare var Worker: { new (scriptURL: string | URL, options?: WorkerOptions): Worker; prototype: Worker };

interface ImportMetaEnv { readonly BAKE_TARGET: 'web' | 'ios' | 'android' | 'mac' | 'windows' }
interface ImportMeta { readonly env: ImportMetaEnv; readonly url: string }
`;
}

/** The `getComputedStyle` properties native elements answer (native-support.json `element`). */
const COMPUTED_STYLE_KEYS = SUPPORT.element.computedStyle.map((k: string) => `'${k}'`).join(' | ');

/**
 * The source line of a markup finding. A plan maps to the line of its outermost element, so
 * this finds the nth `<tag` from there and, for an attribute or a handler, the line of that
 * name inside the element's opening tag.
 */
export function refineLine(text: string | null | undefined, line: number, issue: any): number {
  if (!text || issue.tag === undefined) return line;
  const lines = text.split('\n');
  let from = 0;
  for (let i = 0; i < line - 1 && i < lines.length; i++) from += lines[i].length + 1;
  const open = new RegExp(`<${issue.tag.replace(/[^\w-]/g, '')}(?=[\\s/>])`, 'g');
  open.lastIndex = from;
  let m = open.exec(text);
  for (let k = 0; m && k < issue.nth; k++) m = open.exec(text);
  if (!m) return line;
  let at = m.index;
  if (!issue.id.startsWith('element-')) {
    // The opening tag ends at the first `>` outside {expressions} (handlers contain `=>`).
    let end = at,
      depth = 0;
    for (; end < text.length; end++) {
      const c = text[end];
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const opening = text.slice(at, end);
    const name = issue.subject.replace(/[^\w-]/g, '');
    const a = new RegExp(`(^|[\\s{])${name}(?=[\\s=/>}]|$)`).exec(opening);
    if (a) at += a.index + a[1].length;
  }
  return text.slice(0, at).split('\n').length;
}

// ---------------------------------------------------------------- @bake-native/octane/ui scope

/** Source with comments blanked (same length, newlines kept); strings and templates untouched. */
function blankComments(text: string): string {
  let out = '',
    i = 0;
  while (i < text.length) {
    const c = text[i],
      d = text[i + 1];
    if (c === '/' && d === '/') {
      const e = text.indexOf('\n', i);
      const j = e < 0 ? text.length : e;
      out += ' '.repeat(j - i);
      i = j;
      continue;
    }
    if (c === '/' && d === '*') {
      const e = text.indexOf('*/', i + 2);
      const j = e < 0 ? text.length : e + 2;
      out += text.slice(i, j).replace(/[^\n]/g, ' ');
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const j = stringEnd(text, i);
      out += text.slice(i, j);
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Index just past the string literal (or template) that starts at `i`. */
function stringEnd(text: string, i: number): number {
  const q = text[i];
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') {
      j++;
      continue;
    }
    if (text[j] === q) return j + 1;
    if (q !== '`' && text[j] === '\n') return j;
  }
  return text.length;
}

/** Index just past the `{ … }` that starts at `i` (strings skipped, nesting counted). */
function braceEnd(text: string, i: number): number {
  let depth = 0;
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '"' || c === "'" || c === '`') {
      j = stringEnd(text, j) - 1;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return text.length;
}

/**
 * @bake-native/octane/ui v0.1 fail closed (every target): an import of something @bake-native/octane/ui does not
 * have, and on its components a prop it does not take, a literal value it does not know, or a
 * spread (its keys cannot be checked). Reads the module source: `scope` is ui/scope.js.
 * Returns [{ id, subject, message, index }] (`index`: offset in `text`).
 */
/**
 * The `style` of an @bake-native/octane/ui component on iOS / macOS (a Host's tree is SwiftUI there): an
 * object literal whose keys SwiftUI draws (`scope.UI_SWIFT_STYLE_KEYS`), lengths in px. `raw` is
 * the attribute's `{…}` source. Returns [{ key, what, instead }].
 */
function swiftStyleIssues(raw: string | null, scope: any): { key: string; what: string; instead: string }[] {
  const out: { key: string; what: string; instead: string }[] = [];
  const obj = raw && /^\{\s*\{([\s\S]*)\}\s*\}$/.exec(raw);
  if (!obj) {
    out.push({
      key: 'style',
      what: 'that is not an object literal',
      instead: 'write the style object in place (`style={{ padding: 16 }}`) so its keys can be checked',
    });
    return out;
  }
  // Top-level `key: value` entries (depth 0 commas).
  const parts: string[] = [];
  let depth = 0,
    from = 0,
    quote: string | null = null;
  const body = obj[1];
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(body.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(body.slice(from));
  const LENGTHS = new Set<string>(
    scope.UI_SWIFT_STYLE_KEYS.filter((k: string) => /padding|width|height|radius/i.test(k)),
  );
  for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
    if (part.startsWith('...')) {
      out.push({ key: 'spread', what: 'with a spread', instead: 'list the keys one by one' });
      continue;
    }
    const kv = /^(?:([A-Za-z_$][\w$]*)|(['"])([^'"]*)\2)\s*:\s*([\s\S]*)$/.exec(part);
    const key = kv ? (kv[1] ?? kv[3]) : part.split(/[\s:(]/)[0];
    if (!kv || !scope.UI_SWIFT_STYLE_KEYS.includes(key)) {
      out.push({
        key,
        what: `key \`${key}\``,
        instead: 'a prop of the component (`textStyle`, `spacing`, `alignment`), or plain elements outside the Host',
      });
      continue;
    }
    const v = kv[4].trim();
    const str = /^(['"])([^'"]*)\1$/.exec(v);
    if (LENGTHS.has(key) && str) {
      const ok =
        str[2]
          .trim()
          .split(/\s+/)
          .every((x) => /^-?\d+(\.\d+)?(px)?$/.test(x)) &&
        (key === 'padding' ? str[2].trim().split(/\s+/).length <= 4 : !/\s/.test(str[2].trim()));
      if (!ok) out.push({ key, what: `\`${key}: '${str[2]}'\``, instead: "a length in px (a number, or '16px')" });
    }
  }
  return out;
}

export function uiIssues(
  text: string,
  scope: any,
  target = 'web',
): { id: string; subject: string; index: number; message: string }[] {
  const code = blankComments(text);
  const out: { id: string; subject: string; index: number; message: string }[] = [];
  const add = (id: string, subject: string, index: number, message: string): void => {
    out.push({ id, subject, index, message: `${message} (${id}).` });
  };
  const later = (name: string | undefined, table: Record<string, string>): string =>
    name && table[name] ? `. Instead: ${table[name]}` : '';
  const named = new Map<string, string>(); // local -> exported name
  const spaces = new Set<string>(); // import * as UI
  for (const m of code.matchAll(/\bimport\s+(?!type\b)([^'";]*?)\s*from\s*(['"])@bake-native\/octane\/ui\2/g)) {
    const clause = m[1];
    const base = m.index + m[0].indexOf(clause);
    const star = /\*\s*as\s+([\w$]+)/.exec(clause);
    if (star) spaces.add(star[1]);
    const def = /^([\w$]+)\s*(,|$)/.exec(clause);
    if (def)
      add(
        'ui-component',
        'default',
        base,
        '@bake-native/octane/ui has no default export: import its components by name',
      );
    const braces = /\{([^}]*)\}/.exec(clause);
    if (!braces) continue;
    let at = base + braces.index + 1;
    for (const part of braces[1].split(',')) {
      const spec = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      const index = at + (part.length - part.trimStart().length);
      at += part.length + 1;
      if (!spec || /^\s*type\s/.test(part)) continue;
      const [, name, local] = spec;
      named.set(local ?? name, name);
      const known = scope.UI_COMPONENTS[name] || scope.UI_EXPORTS.includes(name) || name === 'PickerItem';
      if (!known)
        add(
          'ui-component',
          name,
          index,
          `\`${name}\` is not in @bake-native/octane/ui yet${later(name, scope.UI_LATER)}`,
        );
    }
  }
  out.push(...swiftUiIssues(text, scope, code).issues);
  if (!named.size && !spaces.size) return out;
  for (const m of code.matchAll(/<([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?=[\s/>])/g)) {
    const parts = m[1].split('.');
    let comp: string;
    if (spaces.has(parts[0]) && parts.length > 1) comp = parts.slice(1).join('.');
    else if (named.has(parts[0])) comp = [named.get(parts[0]), ...parts.slice(1)].join('.');
    else continue;
    if (comp === 'PickerItem') comp = 'Picker.Item';
    const entry = scope.UI_COMPONENTS[comp];
    if (!entry) {
      if (!scope.UI_EXPORTS.includes(comp))
        add(
          'ui-component',
          comp,
          m.index,
          `\`<${comp}>\` is not in @bake-native/octane/ui yet${later(comp.split('.').pop(), scope.UI_LATER)}`,
        );
      continue;
    }
    // The opening tag's attributes.
    let i = m.index + m[0].length;
    for (;;) {
      while (/\s/.test(code[i] ?? '')) i++;
      if (i >= code.length || code[i] === '>' || code.startsWith('/>', i)) break;
      if (code[i] === '{') {
        const end = braceEnd(code, i);
        if (/^\{\s*\.\.\./.test(code.slice(i, end))) {
          add(
            'ui-spread',
            'spread',
            i,
            `a spread of props onto \`<${comp}>\`: its keys are not known at build time, so they cannot be checked. Instead: pass the props one by one`,
          );
        }
        i = end;
        continue;
      }
      const a = /^[A-Za-z_$][\w$:.-]*/.exec(code.slice(i, i + 200));
      if (!a) break;
      const name = a[0],
        at = i;
      i += name.length;
      while (/\s/.test(code[i] ?? '')) i++;
      let value: string | null = null,
        raw: string | null = null;
      if (code[i] === '=') {
        i++;
        while (/\s/.test(code[i] ?? '')) i++;
        if (code[i] === '"' || code[i] === "'") {
          const end = stringEnd(code, i);
          value = code.slice(i + 1, end - 1);
          i = end;
        } else if (code[i] === '{') {
          const end = braceEnd(code, i);
          raw = code.slice(i, end);
          const lit = /^\{\s*(['"])([^'"\\]*)\1\s*\}$/.exec(raw);
          if (lit) value = lit[2];
          i = end;
        } else break;
      }
      if (name === 'key' || name === 'ref') continue;
      if (name === 'style' && comp !== 'Host' && scope.SWIFT_UI_TARGETS.includes(target)) {
        for (const f of swiftStyleIssues(raw, scope))
          add(
            'ui-style',
            f.key,
            at,
            `\`style\` ${f.what} on \`<${comp}>\` is not drawn on ${target}: inside a Host, SwiftUI draws @bake-native/octane/ui and takes ${scope.UI_SWIFT_STYLE_KEYS.join(', ')} (lengths in px). Instead: ${f.instead}`,
          );
      }
      if (!entry.props.includes(name)) {
        add(
          'ui-prop',
          name,
          at,
          `the prop \`${name}\` of \`<${comp}>\` is not in @bake-native/octane/ui yet${later(name, scope.UI_PROPS_LATER)}`,
        );
        continue;
      }
      const values = entry.values?.[name];
      if (values && value !== null && !values.includes(value)) {
        add(
          'ui-prop-value',
          name,
          at,
          `\`${name}="${value}"\` on \`<${comp}>\` is not supported: @bake-native/octane/ui takes ${values.map((v: string) => `'${v}'`).join(', ')}`,
        );
      }
    }
  }
  return out;
}

/**
 * @bake-native/octane/ui/swift-ui in one module source: the import
 * sites (for ui-swift-ui-target, reported by `bake build` when a SwiftUI component is left in the
 * bundle of a target SwiftUI does not draw on) and the props it does not draw on any target
 * (`scope.SWIFT_UI_PROPS_LATER`, ui-swift-ui-prop). `code` is `text` with comments blanked.
 * Returns { imports: [{ index, module }], issues: [{ id, subject, message, index }] }.
 */
export function swiftUiIssues(
  text: string,
  scope: any,
  code = blankComments(text),
): {
  imports: { index: number; module: string }[];
  issues: { id: string; subject: string; message: string; index: number }[];
} {
  const imports: { index: number; module: string }[] = [],
    issues: { id: string; subject: string; message: string; index: number }[] = [];
  const named = new Map<string, string>(); // local -> exported name
  const spaces = new Set<string>();
  const mods = scope.SWIFT_UI_MODULES.map((m: string) => m.replace(/[/.]/g, '\\$&')).join('|');
  for (const m of code.matchAll(
    new RegExp(String.raw`\bimport\s+(?!type\b)([^'";]*?)\s*from\s*(['"])(${mods})\2`, 'g'),
  )) {
    imports.push({ index: m.index, module: m[3] });
    const star = /\*\s*as\s+([\w$]+)/.exec(m[1]);
    if (star) spaces.add(star[1]);
    const braces = /\{([^}]*)\}/.exec(m[1]);
    for (const part of braces ? braces[1].split(',') : []) {
      const spec = /^\s*([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(part);
      if (spec) named.set(spec[2] ?? spec[1], spec[1]);
    }
  }
  const later = scope.SWIFT_UI_PROPS_LATER ?? {};
  if (!imports.length || !Object.keys(later).length) return { imports, issues };
  for (const m of code.matchAll(/<([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?)(?=[\s/>])/g)) {
    const parts = m[1].split('.');
    const comp =
      spaces.has(parts[0]) && parts.length > 1 ? parts[1] : parts.length === 1 ? named.get(parts[0]) : undefined;
    const props = comp && later[comp];
    if (!props) continue;
    // The opening tag ends at the first `>` outside {expressions} and strings.
    let end = m.index + m[0].length;
    for (; end < code.length && code[end] !== '>'; end++) {
      if (code[end] === '{') end = braceEnd(code, end) - 1;
      else if (code[end] === '"' || code[end] === "'") end = stringEnd(code, end) - 1;
    }
    const opening = code.slice(m.index, end);
    for (const [name, instead] of Object.entries(props)) {
      const a = new RegExp(String.raw`(^|\s)${name}(?=[\s=/>]|$)`).exec(opening);
      if (!a) continue;
      const id = 'ui-swift-ui-prop';
      issues.push({
        id,
        subject: name,
        index: m.index + a.index + a[1].length,
        message: `the prop \`${name}\` of \`<${comp}>\` (@bake-native/octane/ui/swift-ui) is not drawn on iOS or macOS. Instead: ${instead} (${id}).`,
      });
    }
  }
  return { imports, issues };
}

/** The ui-swift-ui-target message: a component of @bake-native/octane/ui/swift-ui rendered on `target`. */
export function swiftUiTargetMessage(module: string, target: string, scope: any, component?: string): string {
  const id = 'ui-swift-ui-target';
  const what = component ? `\`<${component}>\` of \`${module}\`` : `\`${module}\``;
  return `${what} is not supported on ${target}: SwiftUI components are drawn only on ${scope.SWIFT_UI_TARGETS.join(' and ')} (the web gets HTML approximations), so on ${target} they would draw nothing. Instead: ${scope.SWIFT_UI_INSTEAD} (${id}).`;
}

/**
 * `host.emit(...)` in app source text: removed (JS -> native goes through a native module the
 * screen registers, docs/design/native-module-registry.md). [{ id: 'host-emit', message, line, column }].
 */
export function hostEmitIssues(text: string): { id: string; line: number; column: number; message: string }[] {
  if (!text.includes('emit')) return [];
  const out: { id: string; line: number; column: number; message: string }[] = [];
  // Comments and single/double-quoted strings blanked linearly (same length, so columns hold;
  // avoids backtracking regex stack overflow on large embedded string literals).
  const src = blankComments(text);
  let code = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '"' || c === "'") {
      const j = stringEnd(src, i);
      const seg = src.slice(i, j);
      code += seg.includes('\n') ? seg.replace(/[^\n]/g, ' ') : ' '.repeat(j - i);
      i = j;
      continue;
    }
    const nextQuote = (() => {
      const dq = src.indexOf('"', i);
      const sq = src.indexOf("'", i);
      if (dq < 0) return sq;
      if (sq < 0) return dq;
      return dq < sq ? dq : sq;
    })();
    if (nextQuote < 0) {
      code += src.slice(i);
      break;
    }
    code += src.slice(i, nextQuote);
    i = nextQuote;
  }
  code.split('\n').forEach((line, lineIdx) => {
    for (const m of line.matchAll(/(?<![\w$.])host\??\.emit\b/g)) {
      out.push({
        id: 'host-emit',
        line: lineIdx + 1,
        column: m.index + 1,
        message:
          'host.emit was removed: call a native module the screen registers instead (native.<Module>.<function>(...), registered with BakeNativeView(modules: [...]) / bakeNativeView.modules.register(...)); see guides/native-modules',
      });
    }
  });
  return out;
}
