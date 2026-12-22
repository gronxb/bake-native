import { existsSync, readFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { createViteTools, loadReactRefreshWrapper, vitePostcss, type BakeViteOptions } from '@bake-native/bundler-vite';
import { repo } from './toolchain.js';

export function selectRenderer(
  root: string,
  renderer?: string,
  screens?: { allHaveEntries?: boolean; entries?: readonly { entry?: string }[] },
) {
  if (renderer && renderer !== 'react' && renderer !== 'octane')
    throw new Error('Set renderer to "react" or "octane" in bake.config.ts.');
  if (screens?.allHaveEntries && screens.entries?.length) {
    if (renderer) return renderer;
    const hasTsrx = screens.entries.some((s) => s.entry?.endsWith('.tsrx'));
    const hasOther = screens.entries.some((s) => s.entry && !s.entry.endsWith('.tsrx'));
    if (hasTsrx && hasOther)
      throw new Error('Screens mix .tsx and .tsrx entry files. Set renderer to "react" or "octane" in bake.config.ts.');
    return hasTsrx ? 'octane' : 'react';
  }
  const react = existsSync(join(root, 'src/App.tsx'));
  const octane = existsSync(join(root, 'src/App.tsrx'));
  if (!renderer && react && octane)
    throw new Error('Both src/App.tsx and src/App.tsrx exist. Set renderer to "react" or "octane" in bake.config.ts.');
  if (!renderer && !react && !octane && existsSync(join(root, 'src/App.js'))) return 'vanilla';
  if (!renderer && !react && !octane)
    throw new Error(
      'Missing app entry. Use src/App.js for plain JavaScript or export a screen from src/App.tsx for React or src/App.tsrx for Octane.',
    );
  const selected = renderer ?? (react ? 'react' : 'octane');
  if (selected === 'react' ? !react : !octane)
    throw new Error(
      `Missing src/App.${selected === 'react' ? 'tsx' : 'tsrx'}. Export a screen as App or default for the ${selected} renderer.`,
    );
  return selected;
}

function resolveAppTool(root: string, renderer: string, specifier: string) {
  const require = createRequire(pathToFileURL(join(root, 'package.json')));
  try {
    return pathToFileURL(require.resolve(specifier)).href;
  } catch (cause) {
    throw new Error(
      `Cannot resolve ${specifier} from ${root}. Install @bake-native/${renderer} and ${renderer} in the app project.`,
      { cause },
    );
  }
}

export function loadRendererCompiler(root: string, renderer: string) {
  const pkg = `@bake-native/${renderer}/compiler`;
  try {
    return import(resolveAppTool(root, renderer, pkg));
  } catch (err) {
    const checkoutCompiler = join(repo, 'packages', renderer, 'dist/compiler.js');
    if (existsSync(checkoutCompiler)) return import(pathToFileURL(checkoutCompiler).href);
    throw err;
  }
}

export function loadReactCompiler(root: string) {
  return loadRendererCompiler(root, 'react');
}

/** The bundler package supplies Vite. Each app supplies its renderer and compiler. */
export async function loadBuildTools(root: string, renderer = 'octane', options?: BakeViteOptions): Promise<any> {
  const manifest = pathToFileURL(join(root, 'package.json'));
  const resolve = (specifier: string) => resolveAppTool(root, renderer, specifier);
  const vite = await createViteTools(options, import.meta.url);
  if (renderer === 'vanilla') return { ...vite, postcss: vitePostcss };
  if (renderer === 'react') {
    const contract = await loadReactCompiler(root);
    const adapter = dirname(fileURLToPath(resolve('@bake-native/react/renderer')));
    const reactRefreshWrapperPlugin = await loadReactRefreshWrapper();
    return {
      ...vite,
      postcss: vitePostcss,
      react: contract,
      reactRefreshWrapperPlugin,
      // The refresh runtime of `bake dev`: the web page's /@react-refresh, and in a native dev bundle.
      refreshRuntime: join(adapter, 'refresh-runtime.js'),
      // The adapter's stylesheet for every bundle: the React Native defaults of View and Text.
      adapterStyles: [join(adapter, 'primitives.css')],
      version: JSON.parse(readFileSync(new URL(resolve('react/package.json')), 'utf8')).version,
    };
  }
  const compilerURL = resolve('octane/compiler');
  const pluginURL = resolve('octane/compiler/vite');
  const compiler: typeof import('octane/compiler') = await import(compilerURL);
  const plugin: typeof import('octane/compiler/vite') = await import(pluginURL);
  const rendererCompiler = await loadRendererCompiler(root, renderer);
  const octaneManifest = findPackageJSON('octane', manifest)!;
  const adapter = dirname(fileURLToPath(resolve('@bake-native/octane/renderer')));
  const primitives = join(adapter, 'primitives.css');
  const version: string = JSON.parse(readFileSync(octaneManifest, 'utf8')).version;
  return {
    ...vite,
    postcss: vitePostcss,
    compile: compiler.compile,
    octane: plugin.octane,
    compiler: rendererCompiler,
    adapter,
    adapterStyles: existsSync(primitives) ? [primitives] : [],
    version,
  };
}
