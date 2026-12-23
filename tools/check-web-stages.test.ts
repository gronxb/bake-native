import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { STUDIO_WASM, webStages } from './check-web-stages.ts';

const step = (label: string, cmd: string, args: string[], extra = {}) => ({ label, cmd, args, ...extra });
const stages = webStages(step, 'vitest', { CARGO_TARGET_DIR: 'tools-target' });

test('the core test of the docs stage runs after the build, on the file the build writes', () => {
  const docs = stages.docs!();
  const build = docs.findIndex((s) => s.args.includes('@bake-native/docs'));
  const core = docs.findIndex((s) => s.args.includes('tests/style-order/core.test.ts'));
  expect(build).toBe(0);
  expect(core).toBeGreaterThan(build);
  expect(docs[core]!.env).toEqual({ BAKE_CORE_WASM: STUDIO_WASM });

  const script = readFileSync(join(import.meta.dirname, '../docs/scripts/build-studio-wasm.ts'), 'utf8');
  expect(script).toContain("const outDir = join(docsDir, 'public', 'studio');");
  expect(script).toContain("const wasmOut = join(outDir, 'bake-core.wasm');");
  expect(STUDIO_WASM).toBe('docs/public/studio/bake-core.wasm');
});

test('the docs build uses the cargo directory of the tools', () => {
  expect(stages.docs!()[0]!.env).toEqual({ CARGO_TARGET_DIR: 'tools-target' });
});
