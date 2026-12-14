import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'tsdown';

// Ship the hashes of the lockfile's web polyfills. Installing the compiler should
// not install hundreds of megabytes of locale data and source maps.
function webIntlCatalog(here: string) {
  const catalog: Record<string, { version: string; files: Record<string, string> }> = {};
  function add(name: string, from: string) {
    const entry = createRequire(from).resolve(name);
    const dir = dirname(entry);
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (catalog[name]?.version === pkg.version) return;
    if (catalog[name] || !name.startsWith('@formatjs/') || pkg.name !== name)
      throw new Error(`Unexpected FormatJS dependency ${name}@${pkg.version}`);
    const paths = ['package.json', 'LICENSE.md', 'index.js', 'polyfill-force.js', 'add-all-tz.js'];
    if (existsSync(join(dir, 'locale-data')))
      for (const file of readdirSync(join(dir, 'locale-data')).sort())
        if (file.endsWith('.js')) paths.push('locale-data/' + file);
    const files: Record<string, string> = {};
    for (const path of paths) {
      const file = join(dir, path);
      if (existsSync(file)) files[path] = createHash('sha256').update(readFileSync(file)).digest('base64');
    }
    catalog[name] = { version: pkg.version, files };
    for (const dep of Object.keys(pkg.dependencies ?? {})) add(dep, entry);
  }
  const file = join(here, 'package.json');
  for (const name of Object.keys(JSON.parse(readFileSync(file, 'utf8')).devDependencies))
    if (name.startsWith('@formatjs/')) add(name, file);
  return catalog;
}

function writeWebIntlCatalog() {
  const here = dirname(fileURLToPath(import.meta.url));
  mkdirSync(join(here, 'dist'), { recursive: true });
  writeFileSync(join(here, 'dist/formatjs-web.json'), JSON.stringify(webIntlCatalog(here)));
}

export default defineConfig({
  entry: {
    index: 'src/index.ts',
  },
  platform: 'node',
  format: 'esm',
  fixedExtension: false,
  target: 'node22',
  // Fail closed: keep all dependencies external so third-party packages are never silently bundled into dist/.
  deps: {
    onlyBundle: [],
  },
  dts: true,
  onSuccess: writeWebIntlCatalog,
});
