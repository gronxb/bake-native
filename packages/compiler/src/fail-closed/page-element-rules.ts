// Closed-by-default member checking on `document.documentElement` (`__bakePageHtml`)
// and `document.body` (`__bakePageBody`), plus their `.classList`.
import { issue } from '@bake-native/core/host';
import {
  buildConstBindings,
  isFeatureTestPosition,
  isGlobalThisNode,
  OBJECT_PROTO_MEMBERS,
  resolveConstChain,
} from './binding-utils.ts';
import { walkLive } from './dead-branches.ts';
import { staticPropName } from './scope.ts';
import { SUPPORT } from './support.ts';

export function pageElementIssues(
  program: any,
  dead: Set<any>,
  scopes: WeakMap<any, Set<string> | undefined>,
  guardedPaths: WeakMap<any, Set<string>>,
): any[] {
  const allowedMembers = new Set<string>(SUPPORT.element.pageMembers ?? []);
  const allowedClassList = new Set<string>(SUPPORT.element.pageClassListMembers ?? []);
  const bindings = buildConstBindings(program, dead, scopes);

  const pageWhich = (expr: any): 'document.documentElement' | 'document.body' | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (
      cur?.type === 'MemberExpression' &&
      !cur.computed &&
      isGlobalThisNode(cur.object, scopes, bindings) &&
      cur.property?.type === 'Identifier'
    ) {
      if (cur.property.name === '__bakePageHtml') return 'document.documentElement';
      if (cur.property.name === '__bakePageBody') return 'document.body';
    }
    if (cur?.type === 'Identifier' && !scopes.get(cur)) {
      if (cur.name === '__bakePageHtml') return 'document.documentElement';
      if (cur.name === '__bakePageBody') return 'document.body';
    }
    return null;
  };

  const pageClassListWhich = (expr: any): 'document.documentElement' | 'document.body' | null => {
    const cur = resolveConstChain(expr, scopes, bindings);
    if (cur?.type === 'MemberExpression' && staticPropName(cur.property, cur.computed) === 'classList') {
      return pageWhich(cur.object);
    }
    return null;
  };

  const out: any[] = [];
  walkLive(
    program,
    (node, parent) => {
      if (node.type === 'MemberExpression') {
        const prop = staticPropName(node.property, node.computed);
        if (!prop || OBJECT_PROTO_MEMBERS.has(prop)) return;
        if (isFeatureTestPosition(node, parent)) return;

        const style = resolveConstChain(node.object, scopes, bindings);
        if (
          parent?.type === 'AssignmentExpression' &&
          parent.left === node &&
          (prop === 'overflow' || prop === 'overflowY') &&
          style?.type === 'MemberExpression' &&
          staticPropName(style.property, style.computed) === 'style' &&
          pageWhich(style.object) === 'document.body'
        ) {
          out.push({
            ...issue('page-element-member', prop, `document.body.style.${prop}`, null,
              'native scroll locking follows visible modals', 'use <Modal visible={open}>'),
            start: node.property.start,
          });
          return;
        }

        const clOwner = pageClassListWhich(node.object);
        if (clOwner) {
          if (!allowedClassList.has(prop)) {
            out.push({
              ...issue(
                'page-element-member',
                `${clOwner}.classList.${prop}`,
                `${clOwner}.classList.${prop}`,
                null,
                `native ${clOwner}.classList supports only ${[...allowedClassList].join(', ')}`,
                'one of those classList members, or branch on import.meta.env.BAKE_TARGET',
              ),
              start: node.property.start,
            });
          }
          return;
        }

        const owner = pageWhich(node.object);
        if (owner && !allowedMembers.has(prop)) {
          const activeGuards = guardedPaths.get(node);
          if (activeGuards?.has(`${owner}.${prop}`)) return;
          const hint = SUPPORT.element.unsupportedMembers?.[prop];
          out.push({
            ...issue(
              'page-element-member',
              `${owner}.${prop}`,
              `${owner}.${prop}`,
              hint ?? null,
              `native ${owner} supports only ${[...allowedMembers].join(', ')}`,
              `use one of ${[...allowedMembers].join(', ')}, an element handle from a ref, or branch on import.meta.env.BAKE_TARGET`,
            ),
            start: node.property.start,
          });
        }
      }

      if (node.type === 'VariableDeclarator' && node.id?.type === 'ObjectPattern' && node.init) {
        const owner = pageWhich(node.init);
        if (!owner) return;
        for (const p of node.id.properties) {
          if (p.type !== 'Property' || p.value?.type === 'AssignmentPattern') continue;
          const prop = staticPropName(p.key, p.computed);
          if (!prop || allowedMembers.has(prop) || OBJECT_PROTO_MEMBERS.has(prop)) continue;
          const hint = SUPPORT.element.unsupportedMembers?.[prop];
          out.push({
            ...issue(
              'page-element-member',
              `${owner}.${prop}`,
              `${owner}.${prop}`,
              hint ?? null,
              `native ${owner} supports only ${[...allowedMembers].join(', ')}`,
              `use one of ${[...allowedMembers].join(', ')}, or branch on import.meta.env.BAKE_TARGET`,
            ),
            start: p.key.start,
          });
        }
      }
    },
    dead,
  );
  return out;
}
