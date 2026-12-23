import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { HERMES_INTL } from '../intl.ts';
import { intlUses } from '../intl-uses.ts';
import { compilerRoot, readCompilerJson } from '../package-root.ts';
import { isExtension, localeCandidates } from './plan.ts';
import { webPackages } from './web-assets.ts';

let cachedRequire: ReturnType<typeof createRequire> | undefined;
const requireFromCompiler = () => (cachedRequire ??= createRequire(join(compilerRoot, 'package.json')));
const prefix = 'virtual:bake-intl/';
const data = new Set([
  'PluralRules',
  'NumberFormat',
  'DateTimeFormat',
  'RelativeTimeFormat',
  'DisplayNames',
  'ListFormat',
]);
const prerequisites: Record<string, string[]> = {
  getCanonicalLocales: [],
  Locale: ['getCanonicalLocales'],
  NumberFormat: ['PluralRules'],
  DateTimeFormat: ['NumberFormat'],
  RelativeTimeFormat: ['NumberFormat', 'PluralRules'],
  DurationFormat: ['NumberFormat', 'ListFormat'],
  supportedValuesOf: ['DateTimeFormat', 'NumberFormat'],
};

// A dynamic import resolves only after both the constructor and all of its data
// are registered. Keep prerequisite checks inside the missing constructor branch.
function guard(api: string): string {
  return `if (typeof globalThis.Intl?.${api} !== 'function') {
${(prerequisites[api] ?? ['Locale']).map(guard).join('\n')}
await import("${prefix}install/${api}");
}`;
}

function installer(
  api: string,
  locales: string[],
  assets: Map<string, () => Promise<string>>,
  packages?: ReturnType<typeof webPackages>,
) {
  const pkg = '@formatjs/intl-' + api.toLowerCase();
  const has = (file: string) =>
    packages ? packages.has(pkg, file) : existsSync(join(dirname(requireFromCompiler().resolve(pkg)), file));
  const asset = (file?: string) => {
    const spec = file ? pkg + '/' + file : pkg;
    const id = prefix + 'asset/' + spec;
    assets.set(id, async () =>
      packages ? packages.prepare(pkg, file ?? 'index.js') : requireFromCompiler().resolve(spec).replaceAll('\\', '/'),
    );
    return JSON.stringify(id);
  };
  // The upstream force module for Locale also replaces getCanonicalLocales.
  if (api === 'Locale')
    return `import Locale from ${asset()};
Object.defineProperty(globalThis.Intl, "Locale", {value:Locale, configurable:true, writable:true});`;
  const lines = [`import ${asset('polyfill-force.js')};`];
  if (data.has(api)) {
    const aliases = new Map<string, string>();
    const files = new Set<string>();
    for (const tag of locales) {
      const match = localeCandidates(tag).find((id) => has('locale-data/' + id + '.js'));
      if (!match) throw new Error(`Missing FormatJS ${api} data for ${tag}`);
      files.add(match);
      const base = new Intl.Locale(tag).baseName;
      if (api === 'PluralRules' && match !== base) aliases.set(base, match);
    }
    for (const id of files) lines.push(`import ${asset('locale-data/' + id + '.js')};`);
    // PluralRules looks up a requested region before falling back to the default.
    for (const [alias, id] of aliases) {
      lines.push(`Intl.PluralRules.__addLocaleData({locale:"${alias}",data:Intl.PluralRules.localeData["${id}"]});`);
    }
  }
  if (api === 'DateTimeFormat') lines.push(`import ${asset('add-all-tz.js')};`);
  return lines.join('\n');
}

/** ES module evaluation waits for a missing API before running the consumer's
 * top-level statements. A lazy route keeps its checks in its own module graph. */
export function webIntl(locales: string[], parseAst: (s: string) => any, root?: string) {
  const modules = new Map<string, string>();
  const assets = new Map<string, () => Promise<string>>();
  let packages: ReturnType<typeof webPackages> | undefined;
  function prepare(api: string) {
    const name = prefix + 'install/' + api;
    if (modules.has(name)) return;
    // In the source checkout the lockfile already installed the web devDependencies.
    if (root && !existsSync(join(compilerRoot, 'src/formatjs/web.ts')))
      packages ??= webPackages(root, readCompilerJson('dist/formatjs-web.json'));
    modules.set(name, installer(api, locales, assets, packages));
    for (const dependency of prerequisites[api] ?? ['Locale']) prepare(dependency);
  }
  return {
    name: 'bake-web-intl',
    enforce: 'post' as const,
    resolveId(id: string) {
      if (!id.startsWith(prefix)) return;
      if (id.startsWith(prefix + 'asset/')) {
        const resolve = assets.get(id);
        if (resolve) return resolve().then((path) => ({ id: path, moduleSideEffects: true }));
        return;
      }
      if (modules.has(id)) return '\0' + id;
    },
    load(id: string) {
      if (id.startsWith('\0' + prefix)) return modules.get(id.slice(1));
    },
    transform(code: string, id: string) {
      if (
        id.startsWith('\0') ||
        !/\bIntl\b/.test(code) ||
        !/\.(?:[cm]?[jt]sx?|tsrx)$/.test(id.split('?')[0]) ||
        id.replaceAll('\\', '/').includes('/@formatjs/')
      )
        return;
      const used = new Set(
        intlUses(parseAst(code), true)
          .map((u) => u.name)
          .filter((api) => HERMES_INTL.has(api) || isExtension(api)),
      );
      if (!used.size) return;
      const imports = [];
      for (const api of used) {
        prepare(api);
        const name = prefix + 'check/' + api;
        modules.set(name, 'globalThis.Intl ??= {};\n' + guard(api));
        imports.push(`import "${name}";`);
      }
      return { code: imports.join('') + code, map: null };
    },
  };
}
