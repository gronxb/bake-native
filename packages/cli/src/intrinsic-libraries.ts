import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { rangeAccepts } from './third-party.ts';
import { missingPeerMessage } from './primitive-tags.ts';
import { realpathOr } from './build-checks.ts';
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
function packageOf(file: string) {
  for (let dir = dirname(file); dir !== dirname(dir) && basename(dir) !== 'node_modules'; dir = dirname(dir)) {
    const manifest = join(dir, 'package.json');
    if (existsSync(manifest)) return { dir, manifest, pkg: JSON.parse(readFileSync(manifest, 'utf8')) };
  }
}

const isMarkup = (file: string) => isAbsolute(file) && /\.(?:[jt]sx|tsrx)$/.test(file);

export function libraryIntrinsics(file: string, renderer: string | undefined) {
  const found = renderer && isMarkup(file) ? packageOf(file) : undefined;
  if (!found) return false;
  const react = renderer === 'react';
  const { manifest, pkg } = found;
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

/**
 * A package without the renderer peer keeps its tags as written, and a browser draws nothing for
 * `<text>`. Call it for a file that is neither app source nor a library with the peer.
 */
export function checkRendererPeer(code: string, file: string, root: string, renderer: string | undefined) {
  if (!renderer || !isMarkup(file) || /\.web\.[^.]+$/.test(file)) return;
  const peer = `@bake-native/${renderer}`;
  const message = missingPeerMessage(code, file, peer, () => {
    const found = packageOf(file);
    // The app's generated files and the renderer's own components are not a library.
    if (!found || found.pkg.name === peer || realpathOr(found.dir) === realpathOr(root)) return;
    return found.pkg.name ?? found.manifest;
  });
  if (message) throw new Error(message);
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
