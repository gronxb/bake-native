import type { ImportLedger } from '../types.ts';

/** Marks a question that this plugin passes on, so that it is recorded once. */
const ASKED = 'bake-import-ledger';

/** The key of a file: its path without a query, with `/`. */
const fileOf = (id: string): string => id.split('?')[0]!.replaceAll('\\', '/');

/**
 * Remembers which file each import of the app led to. When files come or go, `changed` asks again and names the
 * files with an import that leads somewhere else now: only those have to be compiled again.
 *
 * The plugin must be the first one that resolves, so that it sees the answer of all others.
 */
export function createImportLedger(root: string): ImportLedger {
  const folder = `${fileOf(root).replace(/\/$/, '')}/`;
  // By importing file: what each of its imports led to. Null: to nothing.
  const answers = new Map<string, Map<string, string | null>>();
  const isWatched = (file: string): boolean =>
    file.startsWith(folder) && !file.slice(folder.length).split('/').includes('node_modules');

  return {
    plugin: {
      name: 'bake-import-ledger',
      enforce: 'pre',
      resolveId: {
        order: 'pre',
        async handler(source, importer, options) {
          if (!importer || options?.scan || options?.custom?.[ASKED]) return null;
          const file = fileOf(importer);
          if (!isWatched(file)) return null;
          const custom = { ...options?.custom, [ASKED]: true };
          const found = await this.resolve(source, importer, { ...options, custom, skipSelf: true });
          let imports = answers.get(file);
          if (!imports) answers.set(file, (imports = new Map()));
          imports.set(source, found?.id ?? null);
          return found;
        },
      },
    },
    async changed(ask) {
      // Asking records the new answers, so the old ones are read first.
      const before = [...answers].flatMap(([file, imports]) =>
        [...imports].map(([source, answer]) => ({ file, source, answer })),
      );
      const files = await Promise.all(
        before.map(async ({ file, source, answer }) =>
          (await ask(source, file).catch(() => undefined)) === answer ? undefined : file,
        ),
      );
      return new Set(files.filter((file) => file !== undefined));
    },
    forget(file) {
      if (file === undefined) answers.clear();
      else answers.delete(fileOf(file));
    },
  };
}
