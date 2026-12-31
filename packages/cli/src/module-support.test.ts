import assert from 'node:assert/strict';
import { parseAst } from 'vite';
import { test } from 'vitest';
import { moduleSupport } from './build-checks.ts';
import { nativeBundleUses } from './native-bundle.ts';

const HEAD = 'const native = {};\nfunction hasNative(path) {}\nfunction invoke(module, method) {}\n';
const NATIVE = ['native', 'hasNative', 'invoke'];
/** Audio has code for both targets, Hinge for Android only. */
const MODULES = [
  { name: 'audio', module: 'Audio', platforms: ['ios', 'android'], dir: '', files: [] },
  { name: 'hinge', module: 'Hinge', platforms: ['android'], dir: '', files: [] },
];

function support(code: string) {
  const text = HEAD + code;
  const uses = nativeBundleUses(
    parseAst(text),
    (offset) => ({ file: 'src/App.tsx', line: text.slice(0, offset).split('\n').length }),
    ({ line }: { line: number }) => NATIVE[line - 1],
    MODULES.map(({ module }) => module),
  );
  const { errors, required } = moduleSupport(MODULES, uses, 'ios', {});
  return {
    errors: errors.map(({ line, message }) => `${line} ${message.split('.')[0]}`),
    required: [...required].sort(),
  };
}

test('a call that does not name its module is no call of a module without code for the target', () => {
  // The call may still need every module that the binary has.
  assert.deepEqual(support('invoke(name, "run");'), { errors: [], required: ['Audio'] });
});

test('a call that names the module stops the build, also beside one that does not', () => {
  const error = 'the bundle calls Hinge, but native/hinge has no ios implementation (it implements android)';
  for (const call of ['native.Hinge.angle();', 'native.Hinge[name]();'])
    assert.deepEqual(support(`invoke(name, "run");\n${call}`).errors, [`5 ${error}`], call);
});
