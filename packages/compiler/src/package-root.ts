import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Both src/package-root.ts and the bundled dist/index.js are one directory below packages/compiler.
export const compilerRoot = /* @__PURE__ */ (() =>
  dirname(fileURLToPath(new URL('../package.json', import.meta.url))))();

let cachedCoreRoot: string | undefined;

// Release toolchain jobs may import compiler helpers directly from a fresh checkout before `pnpm install`.
function resolveCoreRoot(): string {
  if (cachedCoreRoot !== undefined) return cachedCoreRoot;
  const fallback = join(compilerRoot, '../core');
  try {
    cachedCoreRoot = dirname(createRequire(import.meta.url).resolve('@bake-native/core/package.json'));
    return cachedCoreRoot;
  } catch (error: any) {
    if (error?.code === 'MODULE_NOT_FOUND' && existsSync(join(fallback, 'package.json'))) {
      cachedCoreRoot = fallback;
      return cachedCoreRoot;
    }
    throw error;
  }
}

export const coreRoot = /* @__PURE__ */ resolveCoreRoot();

export function readCompilerJson(file: string): any {
  return JSON.parse(readFileSync(join(compilerRoot, file), 'utf8'));
}

export function readCoreJson(file: string): any {
  return JSON.parse(readFileSync(join(resolveCoreRoot(), file), 'utf8'));
}
