// Which side of a choice such as `Platform.OS === 'web' ? a : b` runs on the target.
import { bothSides, type Sides, unwrapExpr } from './ast-utils.ts';
import { constantEvaluator } from './dead-branches.ts';

export interface TargetSidesOptions {
  target: string;
  /** Whether `node` is BakeNative's `Platform`. */
  isPlatform: (node: any, scope: any) => boolean;
  /** For source code: whether the bundler kept `node`. It removes the side a build constant from another file rules out. */
  kept?: (node: any) => boolean;
}

const isImportMetaEnv = (n: any): boolean =>
  n?.type === 'MemberExpression' && n.property.name === 'env' && n.object.type === 'MetaProperty';

/** `import.meta.env.BAKE_TARGET` and `Platform.OS` have one value in a build, so a choice on them has one side. */
export function targetSides(scope: any, { target, isPlatform, kept }: TargetSidesOptions): Sides {
  const evaluate = constantEvaluator((node) => {
    const seen = new Set<any>();
    let n = unwrapExpr(node);
    while (n?.type === 'Identifier' && !seen.has(n)) {
      seen.add(n);
      const value = scope.at(n).values.get(n.name);
      if (!value) return n;
      n = unwrapExpr(value);
    }
    if (n?.type !== 'MemberExpression' || n.computed) return n;
    if (n.property.name === 'BAKE_TARGET' && isImportMetaEnv(n.object)) return { type: 'Literal', value: target };
    if (n.property.name === 'OS' && isPlatform(n.object, scope))
      return { type: 'Literal', value: target === 'mac' ? 'macos' : target };
    return n;
  });
  return (choice) => {
    const sides = bothSides(choice);
    if (choice.type === 'ConditionalExpression') {
      const test = evaluate(choice.test);
      if (typeof test === 'boolean') return [test ? choice.consequent : choice.alternate];
      if (!kept || kept(choice.test)) return sides;
      const left = sides.filter(kept);
      return left.length === 1 ? left : sides;
    }
    const left = evaluate(choice.left);
    if (choice.operator === '&&') {
      // A removed literal says nothing: the bundler also moves one to where it is used.
      const removed = kept && choice.right.type === 'ObjectExpression' && !kept(choice.left) && !kept(choice.right);
      return left === false || removed ? [] : sides;
    }
    if (choice.operator === '||' && typeof left === 'boolean') return [left ? choice.left : choice.right];
    return sides;
  };
}
