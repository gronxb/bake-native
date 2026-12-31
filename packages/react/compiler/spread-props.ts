// What a spread in JSX can add, as far as the source shows it: the props of written out objects, the items of arrays.
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { isNullishNode } from 'bake-native/compiler';
import { alternatives, propName } from './source-bindings.ts';

const WRAPPERS = new Set(['TSAsExpression', 'TSSatisfiesExpression', 'TSNonNullExpression', 'ParenthesizedExpression']);

/**
 * The attribute itself, or for a spread choice (`{...(on ? { a } : {})}`) the props of every side that the target can
 * run. A side that is not a written out object stays a spread without a name.
 */
export function spreadProps(attr: any, scope: any): any[] {
  if (attr.name) return [attr];
  const sides = (node: any): any[] => {
    if (WRAPPERS.has(node.type)) return sides(node.expression);
    if (node.type === 'ConditionalExpression' || node.type === 'LogicalExpression')
      return scope.sides(node).flatMap(sides);
    // Spreading these adds nothing.
    if (isNullishNode(node) || (node.type === 'Literal' && !node.value)) return [];
    if (
      node.type === 'ObjectExpression' &&
      node.properties.every((p: any) => p.type === 'Property' && typeof propName(p) === 'string')
    )
      return node.properties.map((p: any) => ({ name: propName(p), node: p, value: p.value }));
    return [{ ...attr, value: node }];
  };
  return sides(attr.value);
}

/** The entries of a `modifiers` value. A spread that is not in every case an array in the source is returned as it is. */
export function modifierEntries(node: any, scope: any, seen: ReadonlySet<any> = new Set()): any[] {
  return alternatives(node, scope).flatMap((entry) => {
    if (entry?.type !== 'SpreadElement') return [entry];
    if (seen.has(entry)) return [entry];
    const inside = new Set(seen).add(entry);
    // `cond && [x]` can spread `false`, which is no list: the absent side counts here.
    return alternatives(entry.argument, scope, new Set(), false, true).flatMap((list) =>
      list?.type === 'ArrayExpression' ? modifierEntries(list, scope, inside) : [entry],
    );
  });
}
