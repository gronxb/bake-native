// The code that binds signals in `style` goes into a release bundle only when a module of the app
// imports `octane/signals`: without that import an app cannot have a signal.
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../src/', import.meta.url)).replaceAll('\\', '/');
const EMPTY = '\0bake:no-style-binder';
const SIGNALS = '\0bake:signals:';

/** The bundler plugin. Only for a release build: in development a later update can add the import. */
export function signalStyles() {
  // The virtual module → what it stands for.
  const resolutions = new Map<string, any>();
  return {
    name: 'bake-signal-styles',
    enforce: 'pre' as const,
    resolveId: {
      order: 'pre' as const,
      filter: { id: /^octane\/signals(\/|$)|\/style-binder-default\.js$/ },
      async handler(this: any, id: string, importer: string | undefined, options: any) {
        const from = importer?.replaceAll('\\', '/');
        if (!id.startsWith('octane/signals')) return from?.startsWith(source) ? EMPTY : null;
        // The binder and Octane read the names of the module. They hold no signal of the app.
        if (!from || from.startsWith(source)) return null;
        if (from.startsWith(SIGNALS)) return resolutions.get(importer!);
        const resolved = await this.resolve(id, importer, { ...options, skipSelf: true });
        if (!resolved || from.startsWith(resolved.id.replaceAll('\\', '/').split('/dist/')[0] + '/')) return resolved;
        resolutions.set(SIGNALS + resolved.id, { ...resolved, source: id });
        return SIGNALS + resolved.id;
      },
    },
    load: {
      filter: { id: /^\0bake:(no-style-binder$|signals:)/ },
      handler(id: string) {
        if (id === EMPTY) return { code: '', moduleSideEffects: false };
        return {
          code: `import { installStyleBinder } from ${JSON.stringify(source + 'style-binder.js')};
installStyleBinder();
export * from ${JSON.stringify(resolutions.get(id).source)};`,
          moduleSideEffects: true,
        };
      },
    },
  };
}
