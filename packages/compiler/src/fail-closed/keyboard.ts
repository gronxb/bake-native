import { parseSync } from '@tsrx/oxc/parser';
import { walkAst } from './ast-utils.ts';
import { unwrap } from './binding-utils.ts';
import { freeReferences, staticPropName } from './scope.ts';

const modules = new Set(['@bake-native/core', '@bake-native/react', '@bake-native/octane', 'react-native']);

export function keyboardSourceIssues(file: string, source: string) {
  return keyboardIssues(parseSync(file, source).program);
}

export function keyboardIssues(program: any) {
  const issues: { id: string; subject: string; message: string; start: number }[] = [];
  const imports = new Map<string, string>();
  const locals = new Set<any>();
  function report(node: any, subject: string) {
    issues.push({
      id: 'keyboard-avoidance-removed',
      subject,
      start: node.start,
      message:
        subject +
        ' was removed. Use KeyboardAvoidingView, KeyboardAwareScrollView, KeyboardStickyView or KeyboardToolbar on the content that should move.',
    });
  }
  for (const stmt of program?.body ?? []) {
    if (!modules.has(stmt.source?.value)) continue;
    for (const spec of stmt.specifiers ?? []) {
      const imported = spec.type === 'ExportSpecifier' ? spec.local : spec.imported;
      const name = imported?.name ?? imported?.value;
      if (name === 'KeyboardAvoidanceMode') report(spec, name);
      if (stmt.type !== 'ImportDeclaration') continue;
      const kind = spec.type === 'ImportNamespaceSpecifier' ? 'namespace' : name;
      if (kind !== 'namespace' && kind !== 'Keyboard') continue;
      imports.set(spec.local.name, kind);
      locals.add(spec.local);
    }
  }
  if (!imports.size) return issues;

  // Ignore only these imports in lexical lookup. Parameters and nested bindings still shadow them.
  const scopes = new WeakMap<any, Set<string> | undefined>();
  freeReferences(program, locals, scopes);
  const aliases = new Map<Set<string>, Map<string, string>>();
  function origin(expr: any): string | undefined {
    const n = unwrap(expr);
    if (n?.type === 'Identifier') {
      const scope = scopes.get(n);
      return scope ? aliases.get(scope)?.get(n.name) : imports.get(n.name);
    }
    if (n?.type === 'TSQualifiedName' && n.right.name === 'Keyboard' && origin(n.left) === 'namespace')
      return 'Keyboard';
    if (
      n?.type === 'MemberExpression' &&
      staticPropName(n.property, n.computed) === 'Keyboard' &&
      origin(n.object) === 'namespace'
    )
      return 'Keyboard';
  }
  function member(base: string | undefined, key: any, computed: boolean) {
    const name = staticPropName(key, computed);
    if (base === 'Keyboard' && name === 'setAvoidanceMode') report(key, 'Keyboard.setAvoidanceMode');
    if (base === 'namespace' && name === 'KeyboardAvoidanceMode') report(key, name);
    if (base === 'namespace' && name === 'Keyboard') return 'Keyboard';
  }
  function bind(pattern: any, base?: string): void {
    if (!base) return;
    if (pattern.type === 'AssignmentPattern') return bind(pattern.left, base);
    if (pattern.type === 'ObjectPattern') {
      for (const p of pattern.properties) {
        if (p.type === 'Property') bind(p.value, member(base, p.key, p.computed));
      }
    } else if (pattern.type === 'Identifier') {
      const scope = scopes.get(pattern);
      if (!scope) return;
      if (!aliases.has(scope)) aliases.set(scope, new Map());
      aliases.get(scope)!.set(pattern.name, base);
    }
  }
  // Collect bindings before checking uses in closures declared above the alias.
  walkAst(program, (n) => {
    if (n.type === 'VariableDeclarator') bind(n.id, origin(n.init));
    if (n.type === 'AssignmentExpression' && n.left.type === 'ObjectPattern') bind(n.left, origin(n.right));
  });
  function check(n: any) {
    if (n.type === 'MemberExpression') member(origin(n.object), n.property, n.computed);
    if (n.type === 'TSQualifiedName') member(origin(n.left), n.right, false);
    if (n.type === 'TSIndexedAccessType') member(origin(n.objectType.exprName), n.indexType.literal, true);
    // The shared runtime visitor omits annotations on bindings, casts and function results.
    if (!n.type.startsWith('TS') || n.expression) {
      if (n.typeAnnotation) walkAst(n.typeAnnotation, check);
      if (n.returnType) walkAst(n.returnType, check);
    }
  }
  walkAst(program, check);
  return issues;
}
