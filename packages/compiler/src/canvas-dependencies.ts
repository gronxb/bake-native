import MagicString from 'magic-string';
import { freeReferences } from './fail-closed/scope.ts';

// Graphics libraries share code between WebGPU, DOM image loaders and WebXR. A native
// canvas supplies its own device and element. No fake browser constructors are installed.
const brands = new Set(['HTMLCanvasElement', 'ImageData', 'ImageBitmap', 'GPURenderBundleEncoder']);
const xr = ['XRWebGLBinding', 'XRGPUBinding', 'XRWebGLLayer', 'XRRigidTransform'];
const constructors = new Set(['CustomEvent', 'ProgressEvent', ...xr]);
const graphics = new Set([...brands, ...xr]);
const candidate = new RegExp('\\b(' + [...graphics].join('|') + ')\\b');

export function canvasDependencies() {
  return {
    name: 'bake-canvas-dependencies',
    enforce: 'post' as const,
    transform(this: { parse(code: string): any }, code: string, id: string) {
      if (!/[\\/]node_modules[\\/]/.test(id) || !/\.[cm]?js$/.test(id.split('?')[0])) return;
      if (!candidate.test(code)) return;
      return guardCanvasOperations(code, this.parse(code));
    },
  };
}

export function guardCanvasOperations(code: string, program: any) {
  const refs = freeReferences(program);
  if (!refs.some((ref) => graphics.has(ref.name))) return;
  const output = new MagicString(code);
  const globals = new Map(refs.filter((r) => !r.guarded).map((r) => [r.node, r]));
  function globalName(node: any) {
    const member = node.type === 'MemberExpression';
    const ref = globals.get(member ? node.property : node);
    return ref && !!ref.member === member ? ref.name : undefined;
  }

  // A missing optional constructor must still fail when the library actually tries to use it.
  function requireGlobal(node: any, name: string) {
    const expr = code.slice(node.start, node.end);
    output.overwrite(
      node.start,
      node.end,
      `(typeof ${expr} !== "undefined" ? ${expr} : (() => { throw new Error("${name} is unavailable on native canvas"); })())`,
    );
  }

  function visit(node: any, deferred: boolean) {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'BinaryExpression' && node.operator === 'instanceof') {
      const name = globalName(node.right);
      if (name && brands.has(name)) {
        // Evaluate the left operand once, even when the constructor is absent.
        const expr = code.slice(node.right.start, node.right.end);
        if (node.start !== node.left.start) output.remove(node.start, node.left.start);
        output.appendRight(node.left.start, `((value) => typeof ${expr} === "function" && value instanceof ${expr})((`);
        output.overwrite(node.left.end, node.end, '))');
        visit(node.left, deferred);
        return;
      }
    }
    if (deferred && node.type === 'NewExpression') {
      const name = globalName(node.callee);
      if (name && constructors.has(name)) requireGlobal(node.callee, name);
    }
    if (deferred && node.type === 'MemberExpression' && !node.computed) {
      const name = globalName(node.object);
      if (
        (name === 'document' && node.property.name === 'createElementNS') ||
        (name === 'XRWebGLBinding' && node.property.name === 'prototype')
      )
        requireGlobal(node.object, name);
    }
    // An optional integration can also register an event at module scope.
    if (
      node.type === 'IfStatement' &&
      node.test.operator === '!==' &&
      node.test.left?.operator === 'typeof' &&
      node.test.right.value === 'undefined'
    ) {
      visit(node.test, deferred);
      visit(node.consequent, true);
      visit(node.alternate, deferred);
      return;
    }
    const nested =
      deferred ||
      node.type === 'FunctionDeclaration' ||
      node.type === 'FunctionExpression' ||
      node.type === 'ArrowFunctionExpression';
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const item of child) visit(item, nested);
      else if (child && typeof child === 'object') visit(child, nested);
    }
  }
  visit(program, false);
  if (output.hasChanged()) return { code: output.toString(), map: output.generateMap({ hires: 'boundary' }) };
}
