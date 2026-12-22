// Closed-by-default member allow-listing for every partial-spec global in `SUPPORT.globals.members`.
import { issue } from '@bake-native/core/host';
import {
  buildConstBindings,
  FUNCTION_PROTO_MEMBERS,
  isFeatureTestPosition,
  isGlobalThisNode,
  OBJECT_PROTO_MEMBERS,
  resolveConstChain,
  unwrap,
} from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { staticPropName, type FreeReference } from './scope.ts';
import { SUPPORT } from './support.ts';

const CONSTRUCTOR_GLOBALS = new Set([
  'URL',
  'AbortSignal',
  'Response',
  'WebSocket',
  'FileReader',
  'DOMException',
  'PerformanceObserver',
]);

const MEMBER_RULE_IDS: Record<string, string> = {
  console: 'global-console',
  performance: 'global-performance',
  crypto: 'global-crypto',
  URL: 'global-url-member',
  AbortSignal: 'global-abort-signal-member',
  Response: 'global-response-member',
  WebSocket: 'global-websocket-member',
  FileReader: 'global-filereader-member',
  DOMException: 'global-dom-exception-member',
  PerformanceObserver: 'global-performance-observer-member',
  document: 'global-document-member',
};

const PAGE_ELEMENT_PROPS = new Set(['documentElement', 'body']);

/**
 * Closed-by-default member allow-listing for every partial-spec global in `SUPPORT.globals.members`
 * (`console`, `performance`, `crypto`, `URL`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`,
 * `DOMException`, `PerformanceObserver`, and rewritten `__bakeDocument`), plus fail-closed rejection
 * of literal and dynamic `document.documentElement` / `document.body` reads and writes.
 *
 * Catches dot reads (`performance.mark`), computed string literals (`console['table']`),
 * destructuring (`const { createObjectURL } = URL`), `globalThis.X.member`, and local `const`
 * aliases (`const p = performance; p.mark()`). Respects `typeof` feature tests, polarity-aware
 * guards, optional call guards, and dead template branches (except `document.documentElement`,
 * `document.body`, and dynamic `document[key]`, which always fail closed on native builds).
 */
export function globalMemberIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
  guardedPaths: WeakMap<any, Set<string>>,
  onlyGlobals?: Set<string>,
  handledDocumentRefs?: Set<any>,
): any[] {
  const membersMap: Record<string, string[]> = SUPPORT.globals.members ?? {};
  const unsupportedMeta: Record<string, { why: string; instead: string }> = SUPPORT.globals.memberUnsupported ?? {};
  const unsupportedGlobals: Record<string, { why: string; instead: string }> = SUPPORT.globals.unsupported ?? {};

  const freeNodesByName = new Map<string, Set<any>>();
  let hasRelevantRef = false;
  for (const r of refs) {
    if (
      r.name === '__bakeDocument' ||
      (r.name === 'document' && (!onlyGlobals || onlyGlobals.has('document'))) ||
      (r.name !== 'document' && Object.hasOwn(membersMap, r.name) && (!onlyGlobals || onlyGlobals.has(r.name)))
    ) {
      hasRelevantRef = true;
    }
    if (r.member) continue;
    let set = freeNodesByName.get(r.name);
    if (!set) freeNodesByName.set(r.name, (set = new Set()));
    set.add(r.node);
  }
  if (!hasRelevantRef) return [];

  const bindings = buildConstBindings(program, dead, scopes);

  const isNullishExpr = (n: any): boolean =>
    (n?.type === 'Literal' && n.value == null) ||
    (n?.type === 'Identifier' && n.name === 'undefined') ||
    (n?.type === 'UnaryExpression' && n.operator === 'void');

  const resolveExpr = (expr: any): any => {
    let cur = resolveConstChain(expr, scopes, bindings);
    const seen = new Set<any>();
    while (cur && !seen.has(cur)) {
      seen.add(cur);
      if (cur.type === 'ConditionalExpression') {
        const c = resolveConstChain(cur.consequent, scopes, bindings);
        const a = resolveConstChain(cur.alternate, scopes, bindings);
        if (isNullishExpr(a)) {
          cur = c;
          continue;
        }
        if (isNullishExpr(c)) {
          cur = a;
          continue;
        }
      } else if (cur.type === 'LogicalExpression' && (cur.operator === '??' || cur.operator === '||')) {
        const r = resolveConstChain(cur.right, scopes, bindings);
        if (isNullishExpr(r)) {
          cur = resolveConstChain(cur.left, scopes, bindings);
          continue;
        }
      }
      break;
    }
    return cur;
  };

  const resolvePropName = (propNode: any, computed: boolean): string | null => {
    const direct = staticPropName(propNode, computed);
    if (direct) return direct;
    if (!computed) return null;
    const resolved = resolveExpr(propNode);
    return staticPropName(resolved, true) ?? null;
  };

  const directRawDocumentRef = (expr: any): any => {
    const cur = unwrap(expr);
    if (cur?.type === 'Identifier' && cur.name === 'document' && freeNodesByName.get('document')?.has(cur)) {
      return cur;
    }
    if (cur?.type === 'MemberExpression' && isGlobalThisNode(cur.object, scopes, bindings)) {
      if (staticPropName(cur.property, cur.computed) === 'document') return cur.property;
    }
    return null;
  };

  const documentTargetKind = (expr: any): 'bakeDocument' | 'rawDocument' | null => {
    const cur = resolveExpr(expr);
    if (!cur) return null;
    if (cur.type === 'Identifier') {
      if (cur.name === '__bakeDocument' && freeNodesByName.get('__bakeDocument')?.has(cur)) return 'bakeDocument';
      if (cur.name === 'document' && freeNodesByName.get('document')?.has(cur)) return 'rawDocument';
      return null;
    }
    if (cur.type === 'MemberExpression' && isGlobalThisNode(cur.object, scopes, bindings)) {
      const prop = staticPropName(cur.property, cur.computed);
      if (prop === '__bakeDocument') return 'bakeDocument';
      if (prop === 'document') return 'rawDocument';
    }
    return null;
  };

  const targetGlobalName = (expr: any): string | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (!cur) return null;
    if (cur.type === 'Identifier') {
      if (cur.name === '__bakeDocument' && freeNodesByName.get('__bakeDocument')?.has(cur)) return 'document';
      // Raw `document` is handled separately for page elements / dynamic indexing and `global-document`.
      if (cur.name === 'document') return null;
      if (Object.hasOwn(membersMap, cur.name) && freeNodesByName.get(cur.name)?.has(cur)) return cur.name;
      return null;
    }
    if (cur.type === 'MemberExpression' && isGlobalThisNode(cur.object, scopes, bindings)) {
      const prop = staticPropName(cur.property, cur.computed);
      if (prop === '__bakeDocument') return 'document';
      if (prop === 'document') return null;
      if (prop && Object.hasOwn(membersMap, prop)) return prop;
    }
    return null;
  };

  const out: any[] = [];
  const report = (globalName: string, prop: string, startNode: any, guardNode: any, ignoreGuards = false): void => {
    if (onlyGlobals && !onlyGlobals.has(globalName)) return;
    const allowed = membersMap[globalName];
    if (!allowed) return;
    if (allowed.includes(prop)) return;
    if (CONSTRUCTOR_GLOBALS.has(globalName) ? FUNCTION_PROTO_MEMBERS.has(prop) : OBJECT_PROTO_MEMBERS.has(prop)) return;
    if (!ignoreGuards) {
      const activeGuards = guardedPaths.get(guardNode);
      if (activeGuards?.has(`${globalName}.${prop}`)) return;
    }

    const fullKey = `${globalName}.${prop}`;
    const customEntry = unsupportedMeta[fullKey] ?? unsupportedGlobals[fullKey];
    const baseRule = MEMBER_RULE_IDS[globalName] ?? `global-${globalName.toLowerCase()}-member`;
    const ruleId = globalName === 'crypto' && unsupportedGlobals[fullKey] ? `global-crypto-${prop}` : baseRule;
    const allowedText = allowed.filter((m) => m !== 'prototype').join(', ');
    out.push({
      ...issue(
        ruleId,
        fullKey,
        fullKey,
        customEntry ?? null,
        `native ${globalName} supports only ${allowedText || 'its documented members'}`,
        globalName === 'console'
          ? 'console.log'
          : `one of ${allowedText || 'the supported members'}, or guard with typeof ${fullKey} !== 'undefined'`,
      ),
      start: startNode.start,
    });
  };

  const reportDynamicDocument = (startNode: any): void => {
    if (onlyGlobals && !onlyGlobals.has('document')) return;
    out.push({
      ...issue(
        'global-document-member',
        'document[dynamic]',
        'dynamic property access on `document`',
        null,
        'native document supports only static visibilityState, hidden, activeElement, and visibilitychange listeners (there are no global documentElement/body elements because several roots can share one app)',
        "put the class or CSS variable on the app's top <View>/<view>, and use the Appearance API for light and dark mode (or branch on import.meta.env.BAKE_TARGET === 'web')",
      ),
      start: startNode.start,
    });
  };

  const checkDocumentPattern = (
    pattern: any,
    rhs: any,
    docKind: 'bakeDocument' | 'rawDocument',
    guardNode: any,
  ): void => {
    let matched = false;
    for (const p of pattern.properties) {
      if (p.type !== 'Property') continue;
      const prop = resolvePropName(p.key, p.computed);
      if (prop && PAGE_ELEMENT_PROPS.has(prop)) {
        report('document', prop, p.key, guardNode, true);
        matched = true;
        continue;
      }
      if (p.computed && !prop) {
        reportDynamicDocument(p.key);
        matched = true;
        continue;
      }
      if (docKind === 'bakeDocument' && prop && p.value?.type !== 'AssignmentPattern') {
        report('document', prop, p.key, guardNode);
      }
    }
    if (matched && docKind === 'rawDocument') {
      const refNode = directRawDocumentRef(rhs);
      if (refNode) handledDocumentRefs?.add(refNode);
    }
  };

  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'MemberExpression') {
        const docKind = documentTargetKind(node.object);
        if (docKind) {
          const prop = resolvePropName(node.property, node.computed);
          if (prop && PAGE_ELEMENT_PROPS.has(prop)) {
            report('document', prop, node.property, node, true);
            if (docKind === 'rawDocument') {
              const refNode = directRawDocumentRef(node.object);
              if (refNode) handledDocumentRefs?.add(refNode);
            }
            return;
          }
          if (node.computed && !prop) {
            reportDynamicDocument(node.property);
            if (docKind === 'rawDocument') {
              const refNode = directRawDocumentRef(node.object);
              if (refNode) handledDocumentRefs?.add(refNode);
            }
            return;
          }
          if (docKind === 'bakeDocument' && prop && !isFeatureTestPosition(node, parent)) {
            report('document', prop, node.property, node);
          }
          return;
        }

        const g = targetGlobalName(node.object);
        if (!g) return;
        const prop = staticPropName(node.property, node.computed);
        if (!prop) return;
        if (isFeatureTestPosition(node, parent)) return;
        report(g, prop, node.property, node);
        return;
      }

      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        const docKind = documentTargetKind(node.init);
        if (docKind) {
          checkDocumentPattern(node.id, node.init, docKind, node);
          return;
        }
        const g = targetGlobalName(node.init);
        if (!g) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property') continue;
          if (p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (prop) report(g, prop, p.key, node);
        }
        return;
      }

      if (node.type === 'AssignmentExpression' && node.left?.type === 'ObjectPattern' && node.right) {
        const docKind = documentTargetKind(node.right);
        if (docKind) {
          checkDocumentPattern(node.left, node.right, docKind, node);
        }
      }
    },
    dead,
  );

  return out;
}
