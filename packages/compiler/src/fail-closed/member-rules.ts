// Closed-by-default member allow-listing for every partial-spec global in `SUPPORT.globals.members`.
import { issue } from '@bake-native/core/host';
import {
  buildConstBindings,
  FUNCTION_PROTO_MEMBERS,
  isFeatureTestPosition,
  isGlobalThisNode,
  OBJECT_PROTO_MEMBERS,
  resolveConstChain,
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
  visualViewport: 'global-visual-viewport-member',
  document: 'global-document-member',
};

/**
 * Closed-by-default member allow-listing for every partial-spec global in `SUPPORT.globals.members`
 * (`console`, `performance`, `crypto`, `URL`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`,
 * `DOMException`, `PerformanceObserver`, `visualViewport`, and rewritten `__bakeDocument`).
 *
 * Catches dot reads (`performance.mark`), computed string literals (`console['table']`),
 * destructuring (`const { createObjectURL } = URL`), `globalThis.X.member`, and local `const`
 * aliases (`const p = performance; p.mark()`). Respects `typeof` feature tests, polarity-aware
 * guards, optional call guards, and dead template branches.
 */
export function globalMemberIssues(
  program: any,
  dead: Set<any>,
  refs: FreeReference[],
  scopes: WeakMap<any, Set<string> | undefined>,
  guardedPaths: WeakMap<any, Set<string>>,
  onlyGlobals?: Set<string>,
): any[] {
  const membersMap: Record<string, string[]> = SUPPORT.globals.members ?? {};
  const unsupportedMeta: Record<string, { why: string; instead: string }> = SUPPORT.globals.memberUnsupported ?? {};
  const unsupportedGlobals: Record<string, { why: string; instead: string }> = SUPPORT.globals.unsupported ?? {};

  const freeNodesByName = new Map<string, Set<any>>();
  let hasRelevantRef = false;
  for (const r of refs) {
    if (
      r.name === '__bakeDocument' ||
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

  const targetGlobalName = (expr: any): string | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (!cur) return null;
    if (cur.type === 'Identifier') {
      if (cur.name === '__bakeDocument' && freeNodesByName.get('__bakeDocument')?.has(cur)) return 'document';
      // Raw `document` is already rejected as `global-document`; only check members on rewritten `__bakeDocument`.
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
  const report = (globalName: string, prop: string, startNode: any, guardNode: any): void => {
    if (onlyGlobals && !onlyGlobals.has(globalName)) return;
    const allowed = membersMap[globalName];
    if (!allowed) return;
    if (allowed.includes(prop)) return;
    if (CONSTRUCTOR_GLOBALS.has(globalName) ? FUNCTION_PROTO_MEMBERS.has(prop) : OBJECT_PROTO_MEMBERS.has(prop)) return;
    const activeGuards = guardedPaths.get(guardNode);
    if (activeGuards?.has(`${globalName}.${prop}`)) return;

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

  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'MemberExpression') {
        const g = targetGlobalName(node.object);
        if (!g) return;
        const prop = staticPropName(node.property, node.computed);
        if (!prop) return;
        if (isFeatureTestPosition(node, parent)) return;
        report(g, prop, node.property, node);
        return;
      }

      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        const g = targetGlobalName(node.init);
        if (!g) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property') continue;
          if (p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (prop) report(g, prop, p.key, node);
        }
      }
    },
    dead,
  );

  return out;
}
