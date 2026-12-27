// Globals that are read from a value that may be the global object: `getGlobal().fetch`. They only decide what a
// bundle includes. They are never a build error, as nobody can tell here which object the value is.
import { staticPropName } from './guards.ts';

/** A member read by name, with the expression it is read from. */
export interface MemberRead {
  name: string;
  /** The property. */
  node: any;
  object: any;
}

/** Collects the reads of the names `wanted`: call it with every node of a program. */
export function collectMemberRead(node: any, parent: any, wanted: (name: string) => boolean, out: MemberRead[]): void {
  const add = (key: any, computed: boolean, object: any): void => {
    const name = staticPropName(key, computed);
    if (name !== undefined && wanted(name)) out.push({ name, node: key, object });
  };
  if (node.type === 'MemberExpression') {
    const written = parent?.type === 'AssignmentExpression' && parent.operator === '=' && parent.left === node;
    if (!written) add(node.property, node.computed, node.object);
    return;
  }
  const [pattern, object] =
    node.type === 'VariableDeclarator'
      ? [node.id, node.init]
      : node.type === 'AssignmentExpression'
        ? [node.left, node.right]
        : [];
  if (pattern?.type === 'ObjectPattern' && object)
    for (const p of pattern.properties) if (p.type !== 'RestElement') add(p.key, p.computed, object);
}
