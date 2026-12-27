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

/** Collects the reads of the names `wanted`: call it with every node of a program. GlobalObjectFlow reads patterns. */
export function collectMemberRead(node: any, parent: any, wanted: (name: string) => boolean, out: MemberRead[]): void {
  if (node.type !== 'MemberExpression') return;
  if (parent?.type === 'AssignmentExpression' && parent.operator === '=' && parent.left === node) return;
  const name = staticPropName(node.property, node.computed);
  if (name !== undefined && wanted(name)) out.push({ name, node: node.property, object: node.object });
}
