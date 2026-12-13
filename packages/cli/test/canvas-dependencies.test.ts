import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { parseAst } from 'vite';
import { canvasDependencies } from '../src/canvas-dependencies.ts';
import { globalIssues } from '../src/fail-closed.ts';

function transform(code: string, file = '/project/node_modules/graphics/index.js') {
  return canvasDependencies().transform.call({ parse: parseAst }, code, file)?.code ?? code;
}

test('optional canvas type checks preserve order, grouping and host constructors', () => {
  for (const name of ['ImageBitmap', 'HTMLCanvasElement', 'ImageData', 'GPURenderBundleEncoder']) {
    const code = transform(`(read(), read()) instanceof ${name}`);
    class Host {}
    let reads = 0;
    const read = () => {
      reads++;
      return new Host();
    };
    expect(runInNewContext(code, { read })).toBe(false);
    expect(reads).toBe(2);
    expect(runInNewContext(code, { read, [name]: Host })).toBe(true);
    expect(reads).toBe(4);
    expect(globalIssues(parseAst(`function check(read) { return ${code} }`))).toEqual([]);
  }
});

test('optional loaders and XR methods fail explicitly only when invoked', () => {
  const code = transform(`
    if (typeof inspector !== 'undefined') inspector.emit(new CustomEvent('register'));
    ({
      available: typeof XRWebGLBinding !== 'undefined',
      layers: () => 'layers' in XRWebGLBinding.prototype,
      xr: () => new globalThis.XRGPUBinding(),
      create: () => document.createElementNS('html', 'canvas'),
      progress: () => new ProgressEvent('progress')
    })`);
  expect(globalIssues(parseAst(code))).toEqual([]);
  const lib = runInNewContext(code);
  expect(lib.available).toBe(false);
  expect(lib.layers).toThrow(/XRWebGLBinding/);
  expect(lib.xr).toThrow(/XRGPUBinding/);
  expect(lib.create).toThrow(/document/);
  expect(lib.progress).toThrow(/ProgressEvent/);
  class Binding {}
  expect(runInNewContext(code, { XRGPUBinding: Binding }).xr()).toBeInstanceOf(Binding);
});

test('application code, local bindings, guarded references and unrelated APIs stay untouched', () => {
  const app = 'function render(x) { return x instanceof ImageBitmap }';
  expect(transform(app, '/project/src/app.js')).toBe(app);
  const scoped = 'function render(ImageBitmap, x) { return x instanceof ImageBitmap }';
  expect(transform(scoped)).toBe(scoped);
  const guarded = 'typeof ImageBitmap !== "undefined" && x instanceof ImageBitmap';
  expect(transform(guarded)).toBe(guarded);
  const unrelated = '/* ImageBitmap */ function load() { return new CustomEvent("ready") }';
  expect(transform(unrelated)).toBe(unrelated);
  const unsupported = 'new XRWebGLBinding(); function load() { return document.querySelector("canvas") }';
  expect(transform(unsupported)).toBe(unsupported);
  expect(globalIssues(parseAst(unsupported)).map((i) => i.subject)).toEqual(['XRWebGLBinding', 'document']);
});
