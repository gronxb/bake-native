import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { rangeAccepts } from './third-party.ts';
import type { Plugin, UserConfig } from 'vite';

const version = '1.0.0';
export const privateReact = 'virtual:bake-react';

function supportsIntrinsics(range: unknown): boolean {
  // Native SDK ranges ignore suffixes. Intrinsics use release versions only.
  if (typeof range !== 'string' || /[-+]|\bv?0\d/.test(range)) return false;
  try {
    return rangeAccepts(range, version);
  } catch {
    return false;
  }
}

function hasReactCondition(exports: unknown): boolean {
  return (
    !!exports &&
    typeof exports === 'object' &&
    (Object.hasOwn(exports, 'bake-react') || Object.values(exports).some(hasReactCondition))
  );
}

// Stop at the package boundary even if a nested dependency has no manifest.
export function libraryIntrinsics(file: string, renderer: string | undefined) {
  if (!renderer || !isAbsolute(file) || !/\.(?:[jt]sx|tsrx)$/.test(file)) return false;
  const react = renderer === 'react';
  for (let dir = dirname(file); dir !== dirname(dir) && basename(dir) !== 'node_modules'; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
    const range = pkg.bakeNative?.intrinsics;
    const peer = pkg.peerDependencies?.[`@bake-native/${renderer}`];
    if (react && !peer && range === undefined && hasReactCondition(pkg.exports))
      throw new Error(
        `${pkg.name ?? manifest} exports bake-react JSX without bakeNative.intrinsics. Declare a range including ${version}.`,
      );
    if (range !== undefined && !supportsIntrinsics(range)) {
      throw new Error(
        `${pkg.name ?? manifest} requires bakeNative.intrinsics ${JSON.stringify(range)}. Expected a release range including ${version}.`,
      );
    }
    return !!peer || (react && range !== undefined && hasReactCondition(pkg.exports));
  }
  return false;
}

// Only compiler-generated imports use the app as issuer. Authored imports keep the library's peers.
export function reactLibraryHooks(root: string, transform: Plugin['transform']) {
  const issuer = join(root, 'package.json');
  const resolveId: Plugin['resolveId'] = {
    filter: { id: /^virtual:bake-react(?:\/jsx-(?:dev-)?runtime)?$/ },
    handler(id) {
      const request = id.replace(privateReact, '@bake-native/react');
      if (process.versions.pnp) return createRequire(issuer)('pnpapi').resolveRequest(request, issuer);
      return this.resolve(request, issuer, { skipSelf: true });
    },
  };
  return {
    resolveId,
    config(config: UserConfig) {
      const resolve = (config.resolve ??= {});
      resolve.conditions = ['bake-react', ...(resolve.conditions ?? ['module', 'browser', 'development|production'])];
      return {
        optimizeDeps: {
          extensions: ['.jsx', '.tsx'],
          rolldownOptions: { plugins: [{ name: 'bake-library-views', resolveId, transform }] },
        },
      };
    },
  };
}
