import { join } from 'node:path';
import { build, type Plugin } from 'vite';
import { compile } from 'octane/compiler';
import { lowerViews } from '../../compiler/lower-views.ts';
import { signalStyles } from '../../compiler/signal-styles.ts';
import { compileNative } from '../native-templates.ts';

const octane = join(import.meta.dirname, '../../src').replaceAll('\\', '/');

type Options = { target: string; dev: boolean; server?: boolean; entry?: string; minify?: boolean; coins?: unknown };

/** `views.tsrx` as one module, built the way `bake build` builds an app: view tags lowered, then compiled. */
export async function buildViews(options: Options) {
  const { target, dev, server = false, minify = false } = options;
  const web = target === 'web';
  const shared = /^(octane\/|@bake-native\/core($|\/host$)|@bake-native\/screens$)/;
  const plugin: Plugin = {
    name: 'signal-style',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source.endsWith('/coins.json')) return '\0coins';
      if (source === '@bake-native/octane') return octane + '/index.js';
      if (source === '@bake-native/octane/ui') return octane + '/ui/index.tsrx';
      if (source.endsWith('.css')) return '\0empty';
      // The benchmark apps have no installed packages of their own.
      if (web)
        return importer !== undefined && /^octane(\/|$)/.test(source) && !importer.startsWith(octane)
          ? this.resolve(source, octane + '/index.js', { skipSelf: true })
          : null;
      // One Octane and one signal registry with the test host, which runs outside this bundle.
      if (source === 'bake:renderer' || source === 'octane') return '\0renderer';
      return shared.test(source) ? { id: import.meta.resolve(source), external: 'absolute' } : null;
    },
    load(id) {
      if (id === '\0empty') return '';
      if (id === '\0coins') return `export default ${JSON.stringify({ coins: options.coins })}`;
      if (id !== '\0renderer') return null;
      return `export * from 'octane/universal/native';
        import { createUniversalStyleRegistry } from 'octane/universal/native';
        export const registerUniversalStyles = createUniversalStyleRegistry(() => {});`;
    },
    transform(code, id) {
      const file = id.split('?')[0].replaceAll('\\', '/');
      if (!file.endsWith('.tsrx')) return null;
      const source = lowerViews(code, file, target)?.code ?? code;
      const compiled = web
        ? compile(source, file, { mode: server ? 'server' : 'client', hmr: false })
        : compileNative(source, file);
      return { code: compiled.code, map: null };
    },
  };
  const output = await build({
    root: octane,
    configFile: false,
    logLevel: 'silent',
    mode: dev ? 'development' : 'production',
    define: {
      'import.meta.env.BAKE_TARGET': JSON.stringify(target),
      __BAKE_TARGET__: JSON.stringify(target),
      __BAKE_DEV__: String(dev),
      'process.env.NODE_ENV': JSON.stringify(dev ? 'development' : 'production'),
    },
    // A release build, as `bake build` makes it.
    plugins: [...(dev ? [] : [signalStyles() as Plugin]), plugin],
    ssr: { noExternal: true },
    build: {
      write: false,
      minify,
      target: 'esnext',
      ssr: server,
      rollupOptions: {
        input: options.entry ?? join(import.meta.dirname, 'views.tsrx'),
        preserveEntrySignatures: 'strict',
        output: { format: 'es', inlineDynamicImports: true },
      },
    },
  });
  const chunks = (Array.isArray(output) ? output : [output]).flatMap((item) => ('output' in item ? item.output : []));
  return chunks.filter((item) => item.type === 'chunk')[0].code;
}
