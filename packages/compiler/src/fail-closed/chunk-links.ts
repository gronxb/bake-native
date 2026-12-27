// `bake dev` keeps each module as a chunk of its own: `const x = require("./x.js"); x.install(globalThis);`.
// This finds what `x.install` is in the other chunk. What it cannot tell is unknown, and then every global counts.
// Not seen: a method that is taken out of its object, exported, and called as `x.method()`, where it hands on its whole
// `this` and so changes another export. In a standard module that `this` is undefined.
import { posix } from 'node:path';
import { lit, walkAst } from './ast-utils.ts';
import { staticPropName, unwrapExpr } from './guards.ts';

/** By name: every value that a chunk gives an export. `undefined`: nobody can tell. */
type Exports = Map<string, any[] | undefined>;

/** The path of `require("./x.js")`. */
function requiredPath(call: any, isFree: (id: any) => boolean): string | undefined {
  if (call?.type !== 'CallExpression' || call.arguments.length !== 1) return undefined;
  if (call.callee.type !== 'Identifier' || call.callee.name !== 'require' || !isFree(call.callee)) return undefined;
  const path = lit(call.arguments[0]);
  return typeof path === 'string' && /^\.\.?\//.test(path) ? path : undefined;
}

type Parents = ReadonlyMap<any, any>;

/** Whether the text writes to a member or deletes it, also through a pattern or a loop. */
function isWritten(member: any, parents: Parents): boolean {
  const parent = parents.get(member);
  switch (parent.type) {
    case 'UpdateExpression':
    case 'ArrayPattern':
    case 'RestElement':
      return true;
    case 'UnaryExpression':
      return parent.operator === 'delete';
    case 'AssignmentExpression':
    case 'AssignmentPattern':
    case 'ForInStatement':
    case 'ForOfStatement':
      return parent.left === member;
    case 'Property':
      return parent.value === member && parents.get(parent).type === 'ObjectPattern';
  }
  return false;
}

/** Whether `this` is that of an object: in a method or a field of a class, a method of an object, or `x.f = function`. */
function isOfObject(node: any, parents: Parents): boolean {
  for (let n = parents.get(node); n; n = parents.get(n)) {
    if (n.type === 'PropertyDefinition' || n.type === 'StaticBlock') return true;
    if (!/^Function/.test(n.type)) continue;
    const { type, left } = parents.get(n);
    if (type === 'AssignmentExpression') return left.type === 'MemberExpression' && left.object.name !== 'exports';
    return type === 'MethodDefinition' || type === 'Property';
  }
  return false;
}

/** What a chunk exports, or `undefined` where its `exports` is used in a way that is not known here. */
function exportsOf(program: any, isFree: (id: any) => boolean): Exports | undefined {
  const out: Exports = new Map();
  let known = true;
  const parents = new Map<any, any>();
  /** Names that `this` may write: it is `exports` outside of functions, and in `f` of `exports.f()`. */
  const byThis: string[] = [];
  const readThis = (n: any, parent: any): void => {
    const name =
      parent.type === 'MemberExpression' && parent.object === n
        ? staticPropName(parent.property, parent.computed)
        : undefined;
    if (name !== undefined && name !== '__proto__') {
      if (isWritten(parent, parents)) byThis.push(name);
    } else if (!/^(?:Binary|Unary)Expression$/.test(parent.type) && !isOfObject(n, parents)) known = false;
  };
  walkAst(program, (n, parent) => {
    parents.set(n, parent);
    if (n.type === 'ThisExpression') readThis(n, parent);
    if (n.type !== 'Identifier' || !/^(?:exports|module)$/.test(n.name)) return;
    if (parent.type === 'MemberExpression' && parent.property === n && !parent.computed) return;
    if (parent.type === 'Property' && parent.key === n && !parent.computed && parent.value !== n) return;
    if (!isFree(n)) return;
    const name = parent.type === 'MemberExpression' ? staticPropName(parent.property, parent.computed) : undefined;
    const around = parents.get(parent);
    if (n.name === 'exports' && name !== undefined && name !== '__proto__') {
      if (around.type === 'AssignmentExpression' && around.left === parent) {
        const before = out.has(name) ? out.get(name) : [];
        out.set(name, around.operator === '=' ? before && [...before, around.right] : undefined);
        return;
      }
      if (!isWritten(parent, parents)) return;
    }
    // `Object.defineProperty(exports, "f", { get })`: the value is unknown, the other exports are not.
    if (parent.type === 'CallExpression' && parent.arguments[0] === n && parent.arguments.length === 3) {
      const { object, property, computed } = unwrapExpr(parent.callee);
      if (object?.name === 'Object' && isFree(object) && staticPropName(property, computed) === 'defineProperty') {
        const key = parent.arguments[1];
        const text = lit(key);
        if (typeof text === 'string') out.set(text, undefined);
        if (typeof text === 'string' || (key.type === 'MemberExpression' && key.object.name === 'Symbol')) return;
      }
    }
    known = false;
  });
  for (const name of byThis) out.set(name, undefined);
  return known ? out : undefined;
}

/** `fileNames`: the file of each chunk, in the order of the programs. `isFree`: whether nobody declares a name. */
export class ChunkLinks {
  private readonly chunks = new Map<string, Exports | undefined>();
  /** The chunk that each `require("./x.js")` gives. */
  private readonly targets = new Map<any, string>();

  constructor(programs: any[], fileNames: readonly string[], isFree: (id: any) => boolean) {
    if (programs.length < 2 || fileNames.length !== programs.length) return;
    for (const [i, program] of programs.entries())
      this.chunks.set(fileNames[i], this.chunks.has(fileNames[i]) ? undefined : exportsOf(program, isFree));
    for (const [i, program] of programs.entries()) {
      const names = new Map<string, string>();
      walkAst(program, (n) => {
        const init = n.type === 'VariableDeclarator' ? unwrapExpr(n.init) : unwrapExpr(n);
        const path = requiredPath(init, isFree);
        if (path === undefined) return;
        const file = posix.join(posix.dirname(fileNames[i]), path);
        this.targets.set(init, file);
        if (n.type !== 'VariableDeclarator' || n.id.type !== 'Identifier') return;
        // One name for two chunks: a use of it may be of either.
        const other = names.get(n.id.name);
        if (other !== undefined && other !== file) this.chunks.set(other, undefined).set(file, undefined);
        names.set(n.id.name, file);
      });
      this.closeHandedOn(program, names);
    }
  }

  /** Another chunk may write to the exports that it holds, or hand them to someone who does. */
  private closeHandedOn(program: any, names: ReadonlyMap<string, string>): void {
    const parents = new Map<any, any>();
    walkAst(program, (n, parent) => {
      parents.set(n, parent);
      const file = n.type === 'Identifier' ? names.get(n.name) : this.targets.get(n);
      if (file === undefined || parent.type === 'ExpressionStatement') return;
      if (parent.type === 'VariableDeclarator' && parent.id === n) return;
      // `const b = require("./b.js")`: `names` has the name.
      if (n.type !== 'Identifier' && parent.type === 'VariableDeclarator' && parent.id.type === 'Identifier') return;
      if (parent.type === 'MemberExpression') {
        if (parent.property === n && !parent.computed) return;
        if (parent.object === n && !isWritten(parent, parents)) return;
      }
      this.chunks.set(file, undefined);
    });
  }

  /** Every value of an export of the chunk that `require()` gives. */
  valuesOf(require: any, name: string): any[] | undefined {
    const file = this.targets.get(require);
    return file === undefined ? undefined : this.chunks.get(file)?.get(name);
  }
}
