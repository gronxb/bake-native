import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

// Both src/package-root.ts and the bundled dist/index.js are one directory below packages/compiler.
export const compilerRoot = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));

// Release toolchain jobs may import compiler helpers directly from a fresh checkout before `pnpm install`.
const workspaceCoreRoot = join(compilerRoot, '../core');
const resolveDir = (id: string, fallback: string, marker: string): string => {
  try {
    return dirname(require.resolve(id));
  } catch (error: any) {
    if (error?.code === 'MODULE_NOT_FOUND' && existsSync(join(fallback, marker))) return fallback;
    throw error;
  }
};

export const coreRoot = /* @__PURE__ */ resolveDir('@bake-native/core/package.json', workspaceCoreRoot, 'package.json');

export function readCompilerJson(file: string): any {
  return JSON.parse(readFileSync(join(compilerRoot, file), 'utf8'));
}

export function readCoreJson(file: string): any {
  return JSON.parse(readFileSync(join(coreRoot, file), 'utf8'));
}
